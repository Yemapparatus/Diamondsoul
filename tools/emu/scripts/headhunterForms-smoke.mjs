#!/usr/bin/env node
// tools/emu/scripts/headhunterForms-smoke.mjs - emulator smoke test of "Headhunter: all forms at once" (DiamondSoul
// mod headhunterForms, experimental) in the window-free emulator (tools/emu). For a test-build ROM made by
// headhunterForms-roms.mjs (gym + headhunterForms):
//   setup    new game, god mode (gym mailbox), gym route to Headhunter's antechamber, through her door; her intro
//            (Soma walked in, input locked) runs;
//   copies   at her intro's end, in the same frame: exactly two copies (uids 0x3D and 0x3E, var A 1, intro step 4) with
//            each form's HP, the original cut to it too, the copies at least the clearance from Soma, only the head
//            helpers of the forms each copy still has (the hag: forms 2 and 3; the lizard: form 3); no second intro
//            (no forced input or input lock for 120 frames); within 400 frames the 0x3D copy is in form 3, the 0x3E
//            copy in form 2 and the original in form 1, all up at once;
//   long     1800 frames with all three fighting (the bot hits, the harness keeps them above 40 HP): nobody changes
//            form, nobody's HP rises above the share, each one keeps acting (at least 2 different AI state / substate /
//            step triples (+0x0A, +0x0B, +0x0C; the lady does all her walking and throwing in state 0 substate 3, its
//            step toggling 0/1, as in Double Headhunter), at least 24 px of movement, never stuck in an empty
//            substate of her AI: 13-19, 34-39, 44-49 of state 0); resources (room and
//            particle slots, affine matrices) sampled;
//   kills    one after another, each kept at HP 3 while the bot hits her: each dies at the end of that bar in her own
//            form (state 2, no refill, no form change); the first two give no orb, no soul and no EXP, BossFlags bit 4
//            stays clear, the fight bit on, the gate holds 2 calls back each, the room stays as it was (BG2 = the shelf
//            of heads, her event bit, the music), the gear stays (no QoL gear reset); the last gives exactly one orb,
//            one soul and her EXP, sets BossFlags bit 4, ends the fight and leaves the room as a vanilla kill does;
//            with the weapon / armor per kill in the build, Soma's gear changes only after the last death;
//            order 1: form 2, form 1, form 3; order 2 (from the savestate with all three up): form 3, form 2, form 1.
//
//   node tools/emu/scripts/headhunterForms-smoke.mjs --rom <hf-*.gba> [--out <dir>] [--json <file>] [--long 1800]
//   node tools/emu/scripts/headhunterForms-smoke.mjs --dir <dir of hf-*.gba> [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { GAME, chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, popcount, readMeta, readOptions, roomEntities, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

export const HF = Object.freeze({
  ram: 0x0203f2f0,
  id: 0x6a,
  uids: { form2: 0x3e, form3: 0x3d },
  update: 0x08081b11,
  flagBit: 4,
  dying: 2,
  rewards: { orb: 0x080d6b0d, soul: 0x080446d5 },
  coreTicks: 0x0203f01c, // u32 in-game frames the core's dispatcher saw (one per game frame)
  coreLastOverride: 0x0203f014, // u32 FrameCounter of the last SetInputOverride call (the core's input-lock stamp)
  status: ['none', 'all forms up', 'one copy refused', 'vanilla forms'],
});

export function readHfOptions(romFile) {
  const { bytes: b } = readOptions(romFile, 'headhunterForms', 'hhf_opts', 0x18);
  const n = b[0x15];
  return {
    flags: b[0], pct: b[1], formHp: b.readUInt16LE(2), maxHp: b.readUInt16LE(4), y: b.readInt16LE(6), update: b.readUInt32LE(8),
    spots: Array.from({ length: n }, (_, i) => b.readInt16LE(0x0c + 2 * i)), clear: b[0x14],
  };
}

export async function hfRam(emu) {
  const b = await emu.readBytes(HF.ram, 0x10);
  return {
    status: b[0], statusText: HF.status[b[0]] ?? String(b[0]), snap: b[1], fights: b[2], placed: b[3], copy2: b.readUInt32LE(4), copy3: b.readUInt32LE(8),
    bars: b[12], noExp: b[13], held: b[14], passed: b[15],
  };
}

/** Head helper types (update 0x08083FD1, +0x20) per Headhunter (+0x14), by uid. */
export async function helperTypes(emu) {
  const ents = await roomEntities(emu);
  const uidOf = new Map(ents.filter((e) => e.id === HF.id && e.update === HF.update).map((e) => [e.addr, e.uid]));
  const out = {};
  for (const e of ents.filter((x) => x.update === 0x08083fd1)) {
    const b = await emu.readBytes(e.addr, 0x24);
    const uid = uidOf.get(b.readUInt32LE(0x14));
    (out[uid ?? 'none'] ??= []).push(b[0x20]);
  }
  for (const k of Object.keys(out)) out[k].sort();
  return out;
}

/** The room's Headhunters with their form (+0x18): the original (not one of the copy uids) and the two copies. */
export async function headhunters(emu) {
  const ents = (await roomEntities(emu)).filter((e) => e.id === HF.id && e.update === HF.update);
  for (const e of ents) e.form = (await emu.readBytes(e.addr + 0x18, 1)).readInt8(0);
  return {
    orig: ents.find((e) => e.uid !== HF.uids.form2 && e.uid !== HF.uids.form3) ?? null,
    form2: ents.find((e) => e.uid === HF.uids.form2) ?? null,
    form3: ents.find((e) => e.uid === HF.uids.form3) ?? null,
    all: ents,
  };
}

async function globals(emu) {
  return {
    bossFlags: await emu.read(AOS.bossFlags, 16), globalFlags: await emu.read(AOS.globalFlags, 32), song: await emu.read(GAME.song, 16),
    events348: await emu.read(GAME.events348, 32), dispcnt: await emu.read(GAME.dispcnt, 16), affine: popcount(await emu.read(GAME.affine, 32)),
    equip: [...(await emu.readBytes(GAME.equip, 6))], level: await emu.read(0x02013279, 8), xp: await emu.read(GAME.xp, 32),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> HF.flagBit) & 1) === 1;
const camX = async (emu) => emu.read(0x0200a09a, 16);

/**
 * Runs until the game itself has done `n` more frames (the core's tick counter): a game frame that makes two
 * Headhunters takes several emulator frames (a lag), and RAM read inside it is half written. Returns the emulator
 * frames that took.
 */
async function gameFrames(emu, n, max = 120) {
  const t0 = await emu.read(HF.coreTicks, 32);
  let f = 0;
  while (f < max && (await emu.read(HF.coreTicks, 32)) - t0 < n) {
    must(await emu.run(1), 'game frame');
    f++;
  }
  return f;
}

/**
 * Kills one Headhunter (by address): her HP is kept at 3 while the bot hits her, until she enters her death state;
 * then watches up to 600 frames until she is gone, counting distinct reward entities (orb, soul). Records her form when
 * she died, whether her HP ever rose by itself (a refill) and the EXP the killing step gave. The simple bot cannot
 * always reach the lizard (form 3 clings to the ceiling and leaps): after 900 frames without the kill the harness puts
 * her beside Soma every 120 frames (counted in `assists`; it never touches her state, only her position).
 */
async function killOne(emu, addr, label, shot) {
  const seen = { orb: new Set(), soul: new Set() };
  const scanRewards = async () => {
    const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
    for (let i = 0; i < 135; i++) {
      const u = buf.readUInt32LE(i * 0x84);
      if (u === HF.rewards.orb) seen.orb.add(i);
      if (u === HF.rewards.soul) seen.soul.add(i);
    }
  };
  const form0 = (await emu.readBytes(addr + 0x18, 1)).readInt8(0);
  let refilled = false;
  let held = false; // her HP was set to 3: from then on only a refill (her next form) raises it
  let lastXp = await emu.read(GAME.xp, 32);
  let xpAtDeath = null;
  let formAtDeath = null;
  let assists = 0;
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr),
    done: async (es, st, n) => {
      await scanRewards();
      const xp = await emu.read(GAME.xp, 32);
      const h = es.find((e) => e.addr === addr && e.id === HF.id && e.update === HF.update);
      if (h && h.state === HF.dying) {
        xpAtDeath = xp - lastXp;
        formAtDeath = (await emu.readBytes(addr + 0x18, 1)).readInt8(0);
        return true;
      }
      lastXp = xp;
      if (!h) return true;
      if (h.hp > 3) {
        if (held) refilled = true;
        await emu.write(addr + 0x34, 16, 3);
        held = true;
      }
      if (n >= 900 && n % 120 < 2) {
        // harness assist: beside Soma (screen 16.16), at his height, no velocity
        const px = await emu.read(0x020004e4 + 0x40, 32);
        const py = await emu.read(0x020004e4 + 0x44, 32);
        await emu.write(addr + 0x40, 32, (px + (24 << 16)) >>> 0);
        await emu.write(addr + 0x44, 32, py >>> 0);
        await emu.write(addr + 0x48, 32, 0);
        await emu.write(addr + 0x4c, 32, 0);
        assists++;
      }
      return false;
    },
    maxFrames: 6000,
  });
  await shot(`${label}-dying.png`);
  // every frame: a soul that appears on Soma is taken within a frame or two
  let goneAfter = null;
  for (let f = 0; f < 600; f++) {
    must(await emu.run(1), 'death');
    await scanRewards();
    if (goneAfter === null && !(await roomEntities(emu)).some((e) => e.addr === addr && e.id === HF.id && e.update === HF.update)) goneAfter = f + 1;
    if (goneAfter !== null && f - goneAfter > 120) break;
  }
  await shot(`${label}-after.png`);
  return { died: r.done && formAtDeath !== null, killFrames: r.frames, swings: r.swings, assists, form0, formAtDeath, refilled, xpAtDeath, goneAfter, orbs: seen.orb.size, souls: seen.soul.size };
}

/** From the savestate with all three up: kill them in `order` (keys of headhunters(): 'form2', 'orig', 'form3'). */
async function killAll(emu, o, name, tag, order, shot, checks, rep, gear) {
  const h0 = await headhunters(emu);
  const targets = order.map((k) => h0[k]);
  if (targets.some((t) => !t)) throw new Error(`${tag}: not all three Headhunters are up`);
  const g0 = await globals(emu);
  const r0 = await hfRam(emu);
  let orbs = 0;
  let souls = 0;
  for (let i = 0; i < targets.length; i++) {
    const last = i === targets.length - 1;
    const before = await globals(emu);
    const k = await killOne(emu, targets[i].addr, `${name}-${tag}-${i + 1}`, shot);
    let after = await globals(emu);
    if (last) {
      for (let n = 0; n < 60 && fightOn(after); n++) {
        must(await emu.run(10), 'fight bit off');
        after = await globals(emu);
      }
      // a weapon / armor per kill grant: the frame hook gives it after BossFlags, once the soul-get box is closed
      // (the box freezes the entities and the dispatcher with MenuState still 1: A while the core's ticks stand still)
      if (gear) {
        for (let n = 0; n < 1500; n += 2) {
          const t = await emu.read(HF.coreTicks, 32);
          must(await emu.run(2), 'gear grant');
          const eq = [...(await emu.readBytes(GAME.equip, 6))];
          if (eq[0] !== g0.equip[0] || eq[4] !== g0.equip[4]) break;
          if ((await emu.read(HF.coreTicks, 32)) === t) must(await emu.press('A', 2, 10), 'soul-get box: A');
        }
        after = await globals(emu);
      }
    }
    const ram = await hfRam(emu);
    const others = (await headhunters(emu)).all.filter((e) => e.hp > 0);
    orbs += k.orbs;
    souls += k.souls;
    rep[`${tag}.${i + 1}`] = { target: order[i], ...k, ram, before, after, othersUp: others.length };
    const p = `${tag}.${i + 1}.${order[i]}`;
    // one bar: she dies in the form she fought in, without a refill or a form change
    checks[`${p}.diesAfterOneBar`] = k.died && !k.refilled && k.formAtDeath === k.form0 && k.goneAfter !== null;
    if (!last) {
      checks[`${p}.noReward`] = k.orbs === 0 && k.souls === 0 && ram.held === r0.held + 2 * (i + 1) && ram.passed === r0.passed;
      checks[`${p}.noExp`] = k.xpAtDeath === 0 && after.xp === before.xp;
      checks[`${p}.fightGoesOn`] = !flagSet(after) && fightOn(after) && others.length === targets.length - 1 - i;
      // a held-back death leaves the room as it was: the shelf of heads (BG2), her event bit, the music
      checks[`${p}.roomAsItWas`] = (after.dispcnt & 0x400) === (g0.dispcnt & 0x400) && (after.events348 & 0x40000) === (g0.events348 & 0x40000) && after.song === g0.song;
      // the epilogue of Create_BossOrb (QoL gear reset, Fuse BossLevels) and the gear per kill wait for the last death
      checks[`${p}.gearKept`] = after.equip.join() === g0.equip.join() && after.level === g0.level;
    } else {
      checks[`${p}.exp`] = k.xpAtDeath > 0;
      checks[`${p}.exactlyOneOrbAndSoul`] = orbs === 1 && souls === 1 && ram.passed === r0.passed + 2;
      checks[`${p}.fightEnds`] = flagSet(after) && !fightOn(after);
      checks[`${p}.likeVanilla`] = (after.dispcnt & 0x400) === 0 && (after.events348 & 0x40000) !== 0;
      checks[`${tag}.counters`] = ram.bars === r0.bars + 3 && ram.noExp === r0.noExp + 2;
      if (gear) checks[`${tag}.gearOnceAfterLast`] = after.equip[0] !== g0.equip[0] || after.equip[4] !== g0.equip[4];
    }
  }
}

export async function runFormsSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runFormsSmoke', args: opts }, () => runFormsSmokeLive(opts));
}

async function runFormsSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readHfOptions(rom);
  const meta = readMeta(rom);
  const gear = Object.keys(meta?.mods ?? {}).some((m) => m === 'weaponPerKill' || m === 'armorPerKill');
  const long = Number(opts.long ?? 1800);
  const checks = {};
  const rep = { rom, outDir, options: { ...o, update: hex(o.update) }, gear, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    rep.screenshots.push(path.join(outDir, file));
  };
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    const a = await gymTo(emu, { target: 'headhunter', tier: opts.tier ?? 'stage', meta });
    rep.arrived = { target: a.target, room: a.status.aos.room };
    const dir = await enterBossRoom(emu, a.target);
    // her intro's end: the module's fight counter moves (the copies come in the same frame)
    const w = await waitUntil(emu, async () => (await hfRam(emu)).fights >= 1, { dir, maxFrames: 6000, nudge: false });
    if (!w.ok) throw new Error('Headhunter\'s intro did not end');
    // the game frame that made the copies takes several emulator frames: let it finish
    const lag = await gameFrames(emu, 2);
    await toughen(emu);
    let ram = await hfRam(emu);
    let h = await headhunters(emu);
    const st0 = (await emu.status()).aos;
    const cx = await camX(emu);
    const roomX = (e) => e && e.x + cx;
    const somaRoomX = st0.player.roomX;
    const view = (e) => e && { roomX: roomX(e), y: e.y, hp: e.hp, form: e.form, intro: e.intro, state: e.state, sub: e.sub, varA: e.varA, uid: e.uid };
    rep.copies = { introFrames: w.frames, lag, somaRoomX, orig: view(h.orig), form2: view(h.form2), form3: view(h.form3), ram };
    checks.copiesAtIntroEnd = ram.status === 1 && ram.placed === 2 && h.all.length === 3 && !!h.form2 && !!h.form3 && ram.copy2 === h.form2.addr && ram.copy3 === h.form3.addr;
    checks.copiesFresh = [h.form2, h.form3].every((c) => c && c.hp === o.formHp && c.intro === 4 && c.varA === 1);
    checks.originalShare = !!h.orig && h.orig.hp === o.formHp && h.orig.form === 1;
    checks.copiesClearOfSoma = [h.form2, h.form3].every((c) => c && Math.abs(roomX(c) - somaRoomX) >= o.clear) && Math.abs(roomX(h.form2) - roomX(h.form3)) >= 64;
    // the head helper of a form a copy skips would bump her substate at the wrong time (it froze the hag): gone
    const helpers = await helperTypes(emu);
    rep.copies.helpers = helpers;
    checks.skippedHeadsGone = (helpers[HF.uids.form2] ?? []).join() === '1,2' && (helpers[HF.uids.form3] ?? []).join() === '2';
    await shot(`${name}-1-copies.png`);
    // no second intro: no SetInputOverride call after her own intro's end (the copies' intro step is 4 at once)
    const override0 = await emu.read(HF.coreLastOverride, 32);
    let forced = 0;
    let locked = 0;
    let upAfter = null;
    for (let f = 0; f < 400; f += 2) {
      must(await emu.run(2), 'forms');
      if (f < 120) {
        if ((await emu.read(HF.coreLastOverride, 32)) !== override0) forced++;
        if (emu.lastStatus.aos.inputLock) locked++;
      }
      if (upAfter === null) {
        h = await headhunters(emu);
        if (h.orig?.form === 1 && h.form2?.form === 2 && h.form3?.form === 3 && h.all.every((e) => e.hp > 0)) upAfter = f + 2;
      }
    }
    h = await headhunters(emu);
    rep.forms = { upAfter, forcedFrames: forced, lockedSamples: locked, orig: view(h.orig), form2: view(h.form2), form3: view(h.form3) };
    checks.noSecondIntro = forced === 0 && locked === 0;
    checks.allFormsUpAtOnce = upAfter !== null && h.orig?.form === 1 && h.form2?.form === 2 && h.form3?.form === 3 && h.all.every((e) => e.hp === o.formHp);
    await shot(`${name}-2-forms.png`);
    await emu.saveState(`${name}-forms.state`);

    // long run: all three fight; the bot hits whoever is nearest, the harness keeps everybody above 40 HP
    const max = { room: 0, particles: 0, affine: 0 };
    let overShare = 0;
    let formChanges = 0;
    let topUps = 0;
    let k = 0;
    const formOf = new Map(h.all.map((e) => [e.addr, e.form]));
    const seenStates = new Map(h.all.map((e) => [e.addr, new Set()]));
    const box = new Map(h.all.map((e) => [e.addr, { x0: e.x, x1: e.x, y0: e.y, y1: e.y }]));
    const deadRun = new Map(h.all.map((e) => [e.addr, 0]));
    let stuck = 0;
    const empty = (st, sub) => st === 0 && ((sub >= 13 && sub <= 19) || (sub >= 34 && sub <= 39) || (sub >= 44 && sub <= 49));
    const r = await chaseAndHit(emu, {
      pick: (es) => {
        const hs = es.filter((e) => e.id === HF.id && e.update === HF.update && e.hp > 0);
        return hs.sort((p, q) => Math.abs(p.x - 120) - Math.abs(q.x - 120))[0];
      },
      maxFrames: long,
      done: async (es, st, n) => {
        for (const e of es.filter((x) => x.id === HF.id && x.update === HF.update)) {
          const f = (await emu.readBytes(e.addr + 0x18, 1)).readInt8(0);
          if (formOf.has(e.addr) && formOf.get(e.addr) !== f) formChanges++;
          formOf.set(e.addr, f);
          seenStates.get(e.addr)?.add(`${e.state}/${e.sub}/${await emu.read(e.addr + 0x0c, 8)}`);
          const bx = box.get(e.addr);
          if (bx) Object.assign(bx, { x0: Math.min(bx.x0, e.x), x1: Math.max(bx.x1, e.x), y0: Math.min(bx.y0, e.y), y1: Math.max(bx.y1, e.y) });
          const run = empty(e.state, e.sub) ? (deadRun.get(e.addr) ?? 0) + 2 : 0;
          deadRun.set(e.addr, run);
          if (run > 60) stuck++;
          if (e.hp > o.formHp) overShare++;
          if (e.hp > 0 && e.hp < 40) {
            await emu.write(e.addr + 0x34, 16, o.formHp); // harness: stray swings must not end anyone here
            topUps++;
          }
        }
        const s = emu.lastStatus.aos.slots;
        max.room = Math.max(max.room, s.room);
        max.particles = Math.max(max.particles, s.particles);
        if (n % 16 < 2) max.affine = Math.max(max.affine, popcount(await emu.read(GAME.affine, 32)));
        if (Math.floor(n / 450) > k) {
          k = Math.floor(n / 450);
          await shot(`${name}-3-long-${String(k).padStart(2, '0')}.png`);
        }
        return false;
      },
    });
    ram = await hfRam(emu);
    h = await headhunters(emu);
    const gl = await globals(emu);
    const moved = [...box.values()].map((b) => Math.max(b.x1 - b.x0, b.y1 - b.y0));
    rep.long = { frames: r.frames, swings: r.swings, max, overShare, formChanges, topUps, ram, hp: h.all.map((e) => e.hp), globals: gl, states: [...seenStates.values()].map((x) => x.size), moved, stuck };
    checks.ranLong = r.frames >= long;
    checks.noFormChange = formChanges === 0 && overShare === 0 && ram.bars === 0;
    checks.allKeepActing = stuck === 0 && [...seenStates.values()].every((x) => x.size >= 2) && moved.length === 3 && moved.every((d) => d >= 24);
    checks.allStillUp = h.all.length === 3 && h.all.every((e) => e.hp > 0) && !flagSet(gl) && fightOn(gl);
    checks.resourcesUnderLimits = max.room < 46 && max.particles < 135 && max.affine < 32;
    await emu.saveState(`${name}-long.state`);

    await killAll(emu, o, name, 'o1', ['form2', 'orig', 'form3'], shot, checks, rep, gear);
    await emu.loadState(`${name}-forms.state`);
    await emu.clearFail();
    await toughen(emu);
    await killAll(emu, o, name, 'o2', ['form3', 'form2', 'orig'], shot, checks, rep, gear);
    const pick = rep.screenshots.filter((f) => !/-long-0[2-4]/.test(f)).slice(0, 16);
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), pick, 4);
  } catch (e) {
    rep.error = e.stack || e.message;
    try {
      await shot(`${name}-error.png`);
    } catch {
      /* runner gone */
    }
  } finally {
    rep.emulator = await emu.close();
  }
  const sl = rep.emulator?.slots;
  checks.slotsUnderLimits = !!sl && sl.roomMax < sl.roomLimit && sl.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^hf-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runFormsSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots }, montage: r.montage }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
