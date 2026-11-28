#!/usr/bin/env node
// tools/verify/r2/r2-emu-weapons.mjs - the round-2 verifier's emulator run on a DiamondSoul ruleset gym build
// (r2-roms.mjs rs-<seed>-gym.gba): a sequence of REAL boss kills from one new game, the way a tester plays it.
//
//   node tools/verify/r2/r2-emu-weapons.mjs --rom <rs-SEED-gym.gba> --out <dir> --plan "creakingSkull:gymseq,manticore:warp,..."
//        [--clean <clean ROM>] [--json <file>] [--pause-test 1]
// ways: gymseq = the gym's "go" from the current state (the user's L+R chord: BossFlags set to the stage mask);
//       warp   = teleport only, BossFlags kept (a normal game's progression); suffix -good for Graham (his soul check
//                satisfied through RAM so his defeat takes the good path).
// Per kill (sampled every frame from the arrival to grant + 150 frames, Graham + 600):
//   * one grant after the boss's BossFlags bit; the granted weapon = kill table [(kills so far) mod 12] (the rule since
//     the round-2 fixes: the n-th kill since the new game gives table [n-1], whatever the gym's "go" did to BossFlags;
//     before them it was max(kills so far, counted bosses down), which skipped entries and ran past the table);
//   * the QoL gear reset runs first and returns the PREVIOUS grant (the first kill: the ROM's starting weapon); Soma
//     holds a marker weapon before the kill so each change is visible;
//   * the weapon is owned, it is not an OP weapon, its record / name / icon read from the emulated ROM bus equal the
//     clean ROM (price bytes +4..+7 aside), the item-name popup after the grant shows the weapon's vanilla name;
//   * windy / bouncy label: in the five arena fights exactly one label with the rolled effect's text, at a frame where
//     the core gate is open (fight, no event / forced input, input not locked, menu 1); none in the other fights, none
//     before the fight; with --pause-test, a pause of 2.5 s in the first arena fight brings no second label;
//   * the speed module's boss counters stay 0 and every name popup of the boss is its own untagged string (605 + id);
//   * screenshots: arrival, label, the grant popup, the EQUIP page after the kill; montages.
// Across the run: the first 12 granted weapons distinct (then the table starts again), none OP, kill numbers +1 each.
import fs from 'node:fs';
import path from 'node:path';
import { GBA, OP_NAMES, STRINGS, hex, montage, popcount, rd32, strAt, tileBytes, weapon, weapons, wkOptions } from './r2-lib.mjs';
import { AOS, AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { GYM_TARGETS, mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { BCG, ENEMY_IDS, FLAG_BITS, entitiesOf, must, step, towardsBoss } from '../../emu/scripts/roomEffects-lib.mjs';

const EQUIPPED = 0x02013268;
const OWNED = 0x020132b4;
const EQUIPPED_SOULS = 0x02013269;
const HUD_MSG = 0x02000420;
const CORE_CALLS = 0x0203f020;
const WK_RAM = 0x0203f340;
const LBL_RAM = 0x0203f7e0;
const SPD_RAM = 0x0203f300;
const LABEL_IDS = { windy: 0x785, bouncy: 0x786, both: 0x787 };
const ARENA = { creakingSkull: 'Creaking Skull', manticore: 'Manticore', greatArmor: 'Great Armor', bigGolem: 'Big Golem', legion: 'Legion' };
const SHARED = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45 };
const GRAHAM_SOUL_CMPS = [0x080d4cf0, 0x080d4cf6, 0x080d4cfc];
const FIGHTING_UPDATE = { graham: 0x080d32f9 };
const FIRST_FORM_UPDATE = { graham: 0x080d42a9 };

const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
const romFile = path.resolve(opt.rom);
const meta = JSON.parse(fs.readFileSync(romFile.replace(/\.gba$/i, '.json'), 'utf8'));
const rom = fs.readFileSync(romFile);
const clean = fs.readFileSync(opt.clean ?? process.env.AOS_ROM);
const name = path.basename(romFile, '.gba');
const out = path.resolve(opt.out);
fs.mkdirSync(out, { recursive: true });
const plan = opt.plan.split(',').map((x) => x.split(':'));

const cleanW = weapons(clean);
const byName = new Map(cleanW.map((w) => [w.name, w.id]));
const OP = OP_NAMES.map((n) => byName.get(n));
const wk = wkOptions(rom, parseInt(meta.wkOpts, 16));
const table = wk.kill;
const starter = rom[0x08014576 - GBA];
const roomLine = meta.spoilerHead.find((l) => /Room effects:/.test(l)) ?? '';
const rolled = Object.fromEntries(Object.entries(ARENA).map(([k, n]) => [k, (new RegExp(`${n} (windy|bouncy)`).exec(roomLine) ?? [])[1] ?? null]));
const labelOn = !!(meta.hooks & (1 << 14));

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const decWk = (b) => ({ lastId: b[0x10], grants: b[0x11], lastIndex: b[0x17], nextK: b[0x1d], mirror: b[0x14], pending: u16(b, 0x06) });
const decLbl = (b) => ({ shown: b[4], mode: b[5], count: u16(b, 6), id: u16(b, 8), frame: u32(b, 0x0c) });
const decSpd = (b) => ({ extra: u32(b, 0x14), skip: u32(b, 0x18), bossExtra: u16(b, 0x1c), bossSkip: u16(b, 0x1e) });

/** The marker: the strongest sword of this ROM that the run never grants (not the starter, not OP). */
function marker(allowOp = false) {
  const pool = new Set([...table, starter]);
  const ids = [...Array(34).keys()].filter((w) => !pool.has(w) && (allowOp || !OP.includes(w)));
  return ids.sort((a, b) => weapon(rom, b).atk - weapon(rom, a).atk)[0];
}
const MARKER = marker();
/** Graham (Kaizo, floating first form): the bot needs reach, so his marker may be any sword (an OP one too; it is
 * only what Soma holds before the kill, never a grant). */
const MARKER_GRAHAM = byName.get('Claimh Solais') ?? marker(true);

function grahamSouls() {
  return GRAHAM_SOUL_CMPS.map((a) => (rom[a - GBA + 1] === 0x28 ? rom[a - GBA] : null));
}

async function sample(emu, keys, slots) {
  const s = await step(emu, keys, { slots });
  const [w, k, l, h, sp, c] = await Promise.all([
    emu.read(EQUIPPED, 8),
    emu.readBytes(WK_RAM, 0x28),
    emu.readBytes(LBL_RAM, 0x10),
    emu.readBytes(HUD_MSG, 4),
    emu.readBytes(SPD_RAM, 0x24),
    emu.read(CORE_CALLS, 32),
  ]);
  s.weapon = w;
  s.wk = decWk(k);
  s.lbl = decLbl(l);
  s.box = { id: u16(h, 0), timer: h[2], kind: h[3] };
  s.spd = decSpd(sp);
  s.calls = c;
  return s;
}

async function goTo(emu, target, how) {
  if (!(await mailbox(emu, 'god', { arg0: 1 })).consumed) throw new Error('god mode: mailbox not consumed');
  const index = GYM_TARGETS.indexOf(target);
  const mb = how.startsWith('gymseq') ? await mailbox(emu, 'gym', { arg0: index, arg1: 4 }) : await mailbox(emu, 'warp', { arg0: index });
  if (!mb.consumed || mb.result !== 0) throw new Error(`${how} ${target}: ${mb.consumed ? mb.resultText : 'mailbox not consumed'}`);
  const t = meta.targets[index];
  const [sector, room] = t.room.split(':').map(Number);
  const want = await roomPointer(emu, sector, room);
  must(await emu.until(AOS.room, 32, '==', want, 600), `${how}: room change`);
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 20 });
  const [bs, br] = t.bossRoom.split(':').map(Number);
  return { target: t, antechamber: want, bossRoom: await roomPointer(emu, bs, br) };
}

async function equipMenuShot(emu, file) {
  await waitForControl(emu, { maxFrames: 4000, stableFrames: 20 });
  await emu.press('START', 4, 4);
  for (let j = 0; j < 120 && (await emu.read(AOS.menuState, 8)) !== 6; j++) must(await emu.run(1), 'menu');
  must(await emu.run(40), 'menu draw');
  await emu.press('DOWN', 4, 12);
  await emu.press('A', 4, 12);
  must(await emu.run(40), 'equip draw');
  await emu.screenshot(file);
  for (let j = 0; j < 20 && (await emu.read(AOS.menuState, 8)) !== 1; j++) await emu.press('B', 4, 16);
  await waitForControl(emu, { maxFrames: 1200, stableFrames: 10 });
  return emu.out(file);
}

/** In-game (bus) view of weapon w against the clean ROM: record (price aside), name pointer + bytes, icon tiles. */
async function busCheck(emu, w) {
  const c = weapon(clean, w);
  const rec = await emu.readBytes(c.rec, 28);
  const recDiff = [...rec].map((v, i) => (v !== c.record[i] ? i : -1)).filter((i) => i >= 0);
  const ptr = await emu.read(c.namePtrAt, 32);
  const len = (await import('./r2-lib.mjs')).strBytes(clean, c.namePtr).length;
  const nameBytes = await emu.readBytes(ptr, len);
  const cleanName = Buffer.from(clean.subarray(c.namePtr - GBA, c.namePtr - GBA + len));
  const t0 = await emu.readBytes(c.tiles[0], 64);
  const t1 = await emu.readBytes(c.tiles[1], 64);
  return {
    recordVanilla: recDiff.every((i) => i >= 4 && i < 8),
    recDiff,
    atk: rec[0x0a],
    vanillaAtk: c.atk,
    namePtrVanilla: ptr === c.namePtr,
    nameBytesVanilla: Buffer.from(nameBytes).equals(cleanName),
    iconVanilla: Buffer.concat([Buffer.from(t0), Buffer.from(t1)]).equals(tileBytes(clean, c.tiles)),
  };
}

async function killOne(emu, target, how, i, ctx) {
  const rec = { i: i + 1, target, how, shots: [] };
  const shot = async (tag) => {
    const f = `${name}-${i + 1}-${target}-${tag}.png`;
    await emu.screenshot(f);
    rec.shots.push(emu.out(f));
    return emu.out(f);
  };
  const g = await goTo(emu, target, how);
  const bit = FLAG_BITS[target];
  const enemyId = ENEMY_IDS[target];
  const flagsBefore = await emu.read(AOS.bossFlags, 16);
  const wk0 = decWk(await emu.readBytes(WK_RAM, 0x28));
  const lbl0 = decLbl(await emu.readBytes(LBL_RAM, 0x10));
  const spd0 = decSpd(await emu.readBytes(SPD_RAM, 0x24));
  rec.flagsBefore = hex(flagsBefore, 4);
  rec.downBefore = popcount(flagsBefore & wk.mask & ~(1 << bit));
  // the module's rule: the kill number = kills since the new game (the gym's stage masks do not count), entry mod 12
  rec.expectedIndex = ctx.next;
  rec.nextKBefore = wk0.nextK;
  rec.expectedWeapon = table[rec.expectedIndex % 12];
  // the QoL reset equips the module's mirror: table [(index - 1) mod 12] = the last grant (the ROM starter before the
  // first kill), also after a gym "go" to a later stage
  const prevEntry = rec.expectedIndex > 0 ? table[(rec.expectedIndex - 1) % 12] : 0xff;
  rec.expectedReset = rec.expectedIndex === 0 ? starter : prevEntry < 59 ? prevEntry : ctx.lastGrant ?? starter;
  rec.lastGrant = ctx.lastGrant ?? starter;
  const mk = target === 'graham' || target === 'headhunter' || opt['reach-marker'] ? MARKER_GRAHAM : MARKER;
  await emu.write(EQUIPPED, 8, mk);
  rec.marker = { id: mk, name: weapon(rom, mk).name };
  await shot('1-arrival');

  // ---- walk in until the fight runs (own loop: every frame sampled)
  const samples = [];
  const dir = towardsBoss(g.target);
  const direct = g.target.method === 'direct' || g.target.method === 'inside';
  let inRoom = direct;
  let still = 0;
  let lastX = null;
  let pressA = 0;
  let nudges = 0;
  let fightAt = null;
  for (let n = 0; n < 6000; n++) {
    const st = emu.lastStatus?.aos;
    if (st && parseInt(st.room, 16) === g.bossRoom) inRoom = true;
    let keys = 'none';
    if (!inRoom) {
      keys = dir;
      if (still >= 20) {
        keys = `${dir}+A`;
        if (still > 32) still = 0;
      }
    } else if (st && st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (st && !inControl(st)) keys = ++pressA % 12 < 2 ? 'A' : 'none';
    else if (n > 240 && nudges < 400) {
      nudges++;
      keys = dir;
    }
    const s = await sample(emu, keys, inRoom && n % 4 === 0);
    s.phase = inRoom ? 'enter' : 'walk';
    samples.push(s);
    if (!inRoom) {
      still = s.p.x === lastX && s.menu === 1 ? still + 1 : 0;
      lastX = s.p.x;
    }
    if (inRoom && s.fight && s.slots && entitiesOf(s.slots, enemyId).some((e) => e.hp > 0)) {
      fightAt = samples.length - 1;
      break;
    }
  }
  await emu.keys('none');
  if (fightAt === null) throw new Error(`${target}: the fight did not start`);
  await emu.write(EQUIPPED, 8, mk);
  if (how.endsWith('-good')) {
    const souls = grahamSouls();
    if (souls.some((x) => x === null)) throw new Error('no BookSouls Graham check in this ROM');
    for (let k = 0; k < 3; k++) await emu.write(EQUIPPED_SOULS + k, 8, souls[k]);
    rec.grahamSouls = souls.map((x) => hex(x, 2));
  }
  await shot('2-fight');

  // ---- the fight: label window (arena bosses), optional pause, then the kill
  const graham = target === 'graham';
  const isArena = !!ARENA[target];
  let labelShot = false;
  let paused = null;
  const fightStart = samples.length;
  const hpArg = graham ? 0 : 1;
  const hpLimit = graham ? 50 : 1;
  let hpSent = false;
  let hpAt = null;
  let lastHp = -1000;
  let bx = null;
  let frozen = 0;
  let flagAt = null;
  let grantAt = null;
  let sawFighter = false;
  let killAt = null;
  const after = graham ? 600 : 150;
  const budget = graham ? 16000 : 8000;
  for (let n = 0; n < budget || (flagAt !== null && grantAt === null && samples.length - flagAt < 4000); n++) {
    const st = emu.lastStatus.aos;
    // arena fights: wait for the label (at most 900 frames) before the kill starts, so the label is seen in a running fight
    const labelPending = isArena && rolled[target] && labelOn && n < 900 && !samples.slice(fightStart).some((x) => x.lbl.count !== lbl0.count);
    if (!hpSent && !labelPending && inControl(st) && (!ctx.pauseTest || !isArena || paused)) {
      const r = await mailbox(emu, 'bossHp', { arg1: hpArg });
      rec.bossHp = r.resultText;
      hpSent = true;
      hpAt = samples.length;
      lastHp = n;
    }
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (frozen >= 10) keys = n % 12 < 2 ? 'A' : 'none';
    else if (!hpSent) keys = 'none';
    else if (flagAt === null && graham) {
      const px = st.player.x;
      const k = [];
      if (bx != null && (Math.abs(bx - px) > 24 || n % 32 < 4)) k.push(bx < px ? 'LEFT' : 'RIGHT');
      if (n % 12 < 4) k.push('B');
      if (n % 40 >= 20 && n % 40 < 32) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    } else if (flagAt === null) {
      const px = st.player.x;
      const d = bx == null ? null : bx < px ? 'LEFT' : 'RIGHT';
      const far = bx != null && Math.abs(bx - px) > 36;
      const k = [];
      if (d && (far || n % 30 < 4)) k.push(d);
      if (n % 14 < 3) k.push('B');
      if (n % 96 >= 64 && n % 96 < 76) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await sample(emu, keys, true);
    s.phase = flagAt === null ? 'fight' : 'after';
    const prevCalls = samples[samples.length - 1]?.calls;
    frozen = s.calls === prevCalls && s.menu === 1 ? frozen + 1 : 0;
    samples.push(s);
    // the label: screenshot a few frames after it shows; then the pause test
    if (!labelShot && s.lbl.count !== lbl0.count && isArena) {
      labelShot = true;
      for (let j = 0; j < 6; j++) samples.push(await sample(emu, 'none', false));
      await shot('3-label');
    }
    if (ctx.pauseTest && isArena && labelShot && !paused && inControl(emu.lastStatus.aos)) {
      const before = decLbl(await emu.readBytes(LBL_RAM, 0x10));
      samples.push(await sample(emu, 'START', false));
      for (let j = 0; j < 150; j++) samples.push(await sample(emu, 'none', false));
      for (let j = 0; j < 200 && emu.lastStatus.aos.menuState !== 1; j++) samples.push(await sample(emu, j % 20 < 4 ? 'B' : 'none', false));
      for (let j = 0; j < 300; j++) samples.push(await sample(emu, 'none', false));
      const afterL = decLbl(await emu.readBytes(LBL_RAM, 0x10));
      paused = { countBefore: before.count, countAfter: afterL.count, activeAfter: samples.slice(-300).filter((x) => x.ds.rm.active === 1).length };
      ctx.pauseTest = false;
    }
    const live = s.slots ? entitiesOf(s.slots, enemyId).filter((e) => e.hp > 0) : [];
    if (opt['debug-shots'] && n % Number(opt['debug-shots']) === 0) {
      await shot(`dbg-${n}`);
      rec.debug ??= [];
      rec.debug.push({ n, hpSent, bx, px: emu.lastStatus.aos.player.x, keys, menu: s.menu, lock: s.lock, fight: s.fight, live: live.map((e) => ({ u: hex(e.update), st: e.state, hp: e.hp, x: e.x })) });
    }
    if (hpSent && killAt === null && n - lastHp >= 300 && live.some((e) => e.hp > hpLimit) && inControl(emu.lastStatus.aos)) {
      await mailbox(emu, 'bossHp', { arg1: hpArg });
      lastHp = n;
    }
    const fighter = FIGHTING_UPDATE[target] ? live.filter((e) => e.update === FIGHTING_UPDATE[target]) : live;
    if (fighter.length) bx = fighter[0].x;
    else if (live.length && !FIGHTING_UPDATE[target]) bx = live[0].x;
    else if (FIRST_FORM_UPDATE[target] && !sawFighter) {
      const px = emu.lastStatus.aos.player.x;
      const first = live.filter((e) => e.update === FIRST_FORM_UPDATE[target] && e.state < 0xe0);
      const near = (first.length ? first : live).sort((a, b) => Math.abs(a.x - px) - Math.abs(b.x - px));
      if (near.length) bx = near[0].x;
    }
    if (fighter.length) sawFighter = true;
    if (hpSent && killAt === null && fighter.length === 0 && (!FIGHTING_UPDATE[target] || sawFighter)) killAt = samples.length - 1;
    if (flagAt === null && (s.bossFlags >> bit) & 1) flagAt = samples.length - 1;
    if (grantAt === null && s.wk.grants !== wk0.grants) grantAt = samples.length - 1;
    if (grantAt !== null && samples.length - 1 - grantAt === 20) {
      rec.popupBox = { ...s.box, text: strAt(rom, rd32(rom, STRINGS + s.box.id * 4)) };
      await shot('4-grant');
    }
    if (grantAt !== null && samples.length - 1 - grantAt >= after) break;
  }
  await emu.keys('none');
  const end = samples[samples.length - 1];
  rec.frames = { fightAt, killAt, flagAt, grantAt, total: samples.length };
  if (grantAt !== null) {
    const g = samples[grantAt];
    rec.atGrant = { gf: hex(g.gf), lock: g.lock, menu: g.menu, gates: hex(g.ds.gates, 2), box: hex(g.box.id, 3), boxTimer: g.box.timer };
  }
  if (flagAt !== null) {
    const a = Math.max(0, flagAt - 10);
    const b = Math.min(samples.length, (grantAt ?? flagAt) + 40);
    rec.trace = samples.slice(a, b).map((x, j) => `${a + j}:gf=${x.gf.toString(16)},box=${x.box.id.toString(16)}/${x.box.timer}/${x.box.kind},g=${x.wk.grants},w=${x.weapon},m=${x.menu},l=${x.lock},gt=${x.ds.gates.toString(16)}`);
  }
  const sid = cleanW[end.weapon]?.sid;
  rec.nameSid = sid;
  rec.nameShownAfterGrant = grantAt !== null && samples.slice(grantAt).some((x) => x.box.id === sid && x.box.timer > 0);
  rec.granted = end.weapon;
  rec.grantedName = weapon(rom, end.weapon).name;
  rec.grants = end.wk.grants - wk0.grants;
  rec.ramIndex = end.wk.lastIndex;
  rec.owned = await emu.read(OWNED + end.weapon, 8);
  // weapon changes from the marker on (after the fight started)
  const changes = [];
  for (let j = fightStart; j < samples.length; j++) if (samples[j].weapon !== samples[j - 1].weapon) changes.push({ j, to: samples[j].weapon, name: weapon(rom, samples[j].weapon).name });
  rec.changes = changes;
  const firstChange = changes[0];
  const bus = await busCheck(emu, end.weapon);
  rec.bus = bus;
  // label facts
  const fightSamples = samples.slice(fightStart);
  const allSamples = samples;
  const lblEvents = [];
  for (let j = 1; j < allSamples.length; j++) if (allSamples[j].lbl.count !== allSamples[j - 1].lbl.count) lblEvents.push({ j, phase: allSamples[j].phase, f: allSamples[j].f, id: hex(allSamples[j].lbl.id, 3), lock: allSamples[j].lock, menu: allSamples[j].menu, gates: hex(allSamples[j].ds.gates, 2), gf: hex(allSamples[j].gf), fight: allSamples[j].fight, box: hex(allSamples[j].box.id, 3) });
  if (allSamples.length && allSamples[0].lbl.count !== lbl0.count) lblEvents.unshift({ j: 0, phase: allSamples[0].phase, id: hex(allSamples[0].lbl.id, 3), lock: allSamples[0].lock, menu: allSamples[0].menu, gates: hex(allSamples[0].ds.gates, 2) });
  const boxIds = [...new Set(allSamples.filter((x) => x.box.timer > 0).map((x) => x.box.id))];
  rec.label = { rolled: rolled[target] ?? null, events: lblEvents, boxIds: boxIds.map((x) => hex(x, 3)), paused };
  // speed: boss counters and the boss's name popups
  const spd1 = end.spd;
  rec.speed = { bossExtra: spd1.bossExtra - spd0.bossExtra, bossSkip: spd1.bossSkip - spd0.bossSkip, extra: spd1.extra - spd0.extra, skip: spd1.skip - spd0.skip };
  const ownName = 605 + enemyId;
  const tagged = SHARED[target] !== undefined ? 0x781 + Object.values(SHARED).indexOf(SHARED[target]) : null;

  const want = rec.expectedWeapon;
  const c = {
    flagSet: flagAt !== null,
    oneGrant: rec.grants === 1,
    grantAfterFlag: grantAt !== null && flagAt !== null && grantAt > flagAt,
    expectedWeapon: rec.granted === want,
    fromTable: table.includes(rec.granted),
    notOp: !OP.includes(rec.granted),
    notRepeated: ctx.kills < 12 ? !ctx.granted.includes(rec.granted) : rec.granted !== ctx.lastGrant,
    nextKModel: rec.nextKBefore === rec.expectedIndex,
    qolResetFirst: !!firstChange && firstChange.to === rec.expectedReset && hpAt !== null && firstChange.j >= hpAt,
    qolResetIsLastGrant: !!firstChange && firstChange.to === rec.lastGrant,
    thenTheNewWeapon: changes.length >= 1 && changes[changes.length - 1].to === rec.granted && changes.every((x, k) => k === changes.length - 1 || x.to === rec.expectedReset),
    owned: rec.owned >= 1,
    busRecordVanilla: bus.recordVanilla && bus.atk === bus.vanillaAtk,
    busNameVanilla: bus.namePtrVanilla && bus.nameBytesVanilla,
    busIconVanilla: bus.iconVanilla,
    popupShowsVanillaName: rec.nameShownAfterGrant && strAt(rom, rd32(rom, STRINGS + rec.nameSid * 4)) === cleanW[rec.granted].name,
    ramIndex: rec.ramIndex === rec.expectedIndex % 12 && end.wk.nextK === rec.expectedIndex + 1,
    // Kaizo Graham's final form runs at +25 % by design (its own speed class); every other boss is never rolled
    bossNeverRolled: target === 'graham' || (rec.speed.bossExtra === 0 && rec.speed.bossSkip === 0),
    bossPopupUntagged: tagged === null || !boxIds.includes(tagged),
  };
  if (isArena && labelOn && rolled[target]) {
    const ev = lblEvents;
    const L = ev[0];
    c.labelOnce = ev.length === 1;
    c.labelText = !!L && parseInt(L.id, 16) === LABEL_IDS[rolled[target]];
    c.labelInFight = !!L && L.fight === true;
    c.labelGateOpen = !!L && L.lock === 0 && L.menu === 1 && (parseInt(L.gates, 16) & BCG.eligible) !== 0 && (parseInt(L.gates, 16) & (BCG.event | BCG.forced)) === 0;
    c.labelInBox = boxIds.includes(LABEL_IDS[rolled[target]]);
    if (paused) c.labelNotAgainAfterPause = paused.countAfter === paused.countBefore && paused.activeAfter > 0;
  } else {
    c.noLabel = lblEvents.length === 0 && !boxIds.some((x) => x >= 0x785 && x <= 0x787);
  }
  rec.checks = c;
  rec.pass = Object.values(c).every(Boolean);
  ctx.kills++;
  ctx.next = rec.expectedIndex + 1;
  ctx.granted.push(rec.granted);
  ctx.lastGrant = rec.granted;
  ctx.indices.push(end.wk.nextK - 1);
  // EQUIP page
  try {
    rec.equipShot = await equipMenuShot(emu, `${name}-${i + 1}-${target}-5-equip.png`);
  } catch (e) {
    rec.equipError = e.message;
  }
  return rec;
}

const report = { rom: name, crc32: meta.crc32, seed: meta.seed, table: table.map((w) => (w === 0xff ? null : weapon(rom, w).name)), starter: weapon(rom, starter).name, marker: weapon(rom, MARKER).name, rolled, labelOn, kills: [] };
const emu = await AosEmu.start({ rom: romFile, outDir: out });
try {
  await newGameToControl(emu);
  report.startWeapon = await emu.read(EQUIPPED, 8);
  const ctx = { kills: 0, next: 0, granted: [], lastGrant: null, indices: [], pauseTest: opt['pause-test'] === '1' };
  for (let i = 0; i < plan.length; i++) {
    const [target, how] = plan[i];
    let r;
    try {
      r = await killOne(emu, target, how, i, ctx);
    } catch (e) {
      r = { i: i + 1, target, how, error: e.stack || e.message, pass: false };
      try {
        await emu.screenshot(`${name}-${i + 1}-${target}-x-error.png`);
      } catch {
        /* ignore */
      }
    }
    report.kills.push(r);
    console.error(JSON.stringify({ i: r.i, target, how, pass: r.pass, granted: r.grantedName, expected: r.expectedWeapon !== undefined ? weapon(rom, r.expectedWeapon).name : null, idx: r.expectedIndex, ramIdx: r.ramIndex, reset: r.changes?.map((x) => x.name), label: r.label?.events?.map((x) => x.id), fail: r.checks ? Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k) : r.error }));
    if (r.error) break;
  }
  const got = report.kills.filter((k) => k.granted !== undefined).map((k) => k.granted);
  report.sequence = got.map((w) => weapon(rom, w).name);
  report.checks = {
    startsWithStarter: report.startWeapon === starter,
    allKillsRun: report.kills.length === plan.length && report.kills.every((k) => !k.error),
    distinct: new Set(got.slice(0, 12)).size === Math.min(got.length, 12) && got.every((w, i) => i === 0 || w !== got[i - 1]),
    noneOp: got.every((w) => !OP.includes(w)),
    indicesIncreasing: ctx.indices.every((x, k) => x === k),
    includesJulius: report.kills.some((k) => k.target === 'julius' && k.pass),
    includesGraham: report.kills.some((k) => k.target === 'graham' && k.pass),
    everyKillPasses: report.kills.every((k) => k.pass),
  };
} finally {
  const rep = await emu.close();
  report.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames, slots: rep.slots };
}
report.checks.emulatorOk = report.emulator?.result === 'ok';
report.pass = Object.values(report.checks).every(Boolean);
const shotsOf = (tag) => report.kills.flatMap((k) => (k.shots ?? []).filter((s) => s.includes(tag)));
report.montages = {
  equip: await montage(path.join(out, `${name}-equip-montage.png`), report.kills.map((k) => k.equipShot), 4),
  grant: await montage(path.join(out, `${name}-grant-montage.png`), shotsOf('-4-grant'), 4),
  label: await montage(path.join(out, `${name}-label-montage.png`), shotsOf('-3-label'), 4),
};
if (opt.json) fs.writeFileSync(path.resolve(opt.json), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ rom: name, pass: report.pass, checks: report.checks, sequence: report.sequence, emulator: report.emulator?.result }, null, 1));
process.exitCode = report.pass ? 0 : 2;
