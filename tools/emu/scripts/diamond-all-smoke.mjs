#!/usr/bin/env node
// tools/emu/scripts/diamond-all-smoke.mjs - every DiamondSoul mod at once in the window-free emulator (tools/emu).
// For an all-mods TEST BUILD (diamond-all-roms.mjs): boot, new game, then every gym target through gym-matrix.mjs
// (teleport with the stage loadout, walk through the boss door, wait for the fight) and let each fight run
// --fight-frames frames (default 1800). Every 150 frames it checks the DiamondSoul RAM: the magic 'DSOL' and the
// canary intact, the core's in-game tick counter running, and the hook mask = every frame hook the ROM installs (all
// mods' hooks called in the same frame); it also keeps Soma's max HP and HP at 9999 (one hit above max HP passes god
// mode) and records each module's counters. Balore: Soma walks towards him first (his cutscene waits until then).
// After each fight, probes: the first target a weapon grant (mailbox fakeKill) and the hook-off toggle (only the gym's
// hook runs, the speed counters stop, then every hook again); Headhunter: the copy is there; Julius: at 480 HP the
// twin appears (since 2026-10-22 after his own Grand Cross when it is still due, so within 1800 frames); Chaos core: the DVD direction survives a 200-frame pause, and at 450 HP the desperation snake spawns;
// (2026-10-20, the newer switches) Balore: Double Balore (stacked) has both bodies up, the original's hands drew from
// the game's RNG and the copy's from his own stream with exactly the seed's strikes-at-once (fistChoices); how often
// a copy's hand stood exactly on an original's is reported; Death (2026-10-22: Death phase 2: sickles; the double /
// +25 % probe stays for ROMs built before their retirement): his first form is beaten (HP 1, the bot), then 480 frames
// of the second form: the sickle tiles loaded (status "tiles loaded"), sickles coming at the rate;
// Graham: his first form for at least 900 frames and on (at most 3600) until both of his attack kinds were seen (he
// picks them at random), Kaizo Graham builds (sidecar `kaizo`) with fusecv's delays of 8 after a shot and curving
// fireballs and no final-form extra update yet, the others (no Graham mod) with the vanilla delay and straight fireballs.
// Screenshots: arrival, fight start, mid-fight, after the probes. Any watchdog event (crash, hang, reset) fails the
// target.
//
//   node tools/emu/scripts/diamond-all-smoke.mjs --dir <dir with all-*.gba> [--fight-frames 1800] [--targets a,b]
//   node tools/emu/scripts/diamond-all-smoke.mjs --rom <all-*.gba> ...
//   --jobs N: one process per ROM, N at once (each its own runner and emu slot; logs in <out>/logs)
// Writes <dir>/all-smoke.json and one montage per ROM (<name>-montage.png: the mid-fight shot of every target).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { bossEntities, mailbox, runGymMatrix } from './gym-matrix.mjs';
import { installedHooks, kaizoLinked } from './diamond-all-lib.mjs';
import { montage } from './chaosDvd-lib.mjs';
import { DBT, dbtFistRam, dbtRam, fistChoices, readDbtOptions } from './doubleBaloreTogether-smoke.mjs';
import { DP, census, dpRam, readDpOptions } from './deathPhase2-smoke.mjs';
import { SK } from './deathPhase2Sickles-smoke.mjs';
import { chaseAndHit, popcount, readMeta, toughen } from './juliusTwin-lib.mjs';
import { SPD_RAM, decodeSpeedRam } from './enemySpeed-lib.mjs';
import { jobsOption, runJobs } from '../jobs.mjs';
import { EMU_FULL, emuTier, emuTierSettings, fightBudget } from '../tier.mjs';

const DS = 0x0203f000;
const CANARY = [0x554f5344, 0x41432d4c, 0x5952414e, 0x214b4f2d]; // core CANARY_WORD0-3 ("DSOUL-CANARY-OK!")
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');
const ROOM_SLOT0 = 0x020012d0;
const ENTITY = 0x84;
const entityAddr = (slot) => ROOM_SLOT0 + (slot - 0x1b) * ENTITY;
const CHAOS_CORE_UPDATE = '0x080A6ED5';
/** Julius's Grand Cross (FUN_080D1ADC's entity: Julius's enemy id 0x6E). */
const JULIUS_CROSS_UPDATE = '0x080D2369';

/** Balore waits in a cutscene (fight bit already set) until Soma comes close: walk towards him until input is forced. */
async function approach(emu, dir, maxFrames = 600) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0; // BCG_FORCED
  let spent = 0;
  while (spent < maxFrames && (await forced())) {
    await emu.run(10); // the door walk-in still holds the input
    spent += 10;
  }
  while (spent < maxFrames) {
    await emu.keys(dir);
    await emu.run(10);
    spent += 10;
    if (await forced()) break; // the cutscene took over
  }
  await emu.keys('none');
  return spent;
}

const GRAHAM_FORM1 = 0x080d42a9; // Graham's first form (kaizoGraham-smoke.mjs FORM1)
const GRAHAM_P1_ORB = 0x080d50e1; // its fireballs (+0x14 != 0: a shot; vel / acc y at +0x4C / +0x54, vanilla 0)
const BOSS_GATES = 0x0203f046; // the core's boss-context gates (bit 7: the boss parts may get their extra updates)

function ran(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/** Room entities with the raw fields the newer probes need. */
async function slotList(emu) {
  const buf = await emu.readBytes(ROOM_SLOT0, 0x2e * ENTITY);
  const out = [];
  for (let i = 0; i < 0x2e; i++) {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update) continue;
    out.push({
      slot: 0x1b + i, addr: ROOM_SLOT0 + o, update, state: buf[o + 0x0a], sub: buf[o + 0x0b], b0d: buf[o + 0x0d], w14: buf.readUInt32LE(o + 0x14), owner: buf.readUInt32LE(o + 0x18),
      hp: buf.readInt16LE(o + 0x34), x: buf.readInt16LE(o + 0x42), y: buf.readInt16LE(o + 0x46), vy: buf.readInt32LE(o + 0x4c), ay: buf.readInt32LE(o + 0x54),
    });
  }
  return out;
}

/**
 * Double Balore (stacked) during the fight (every sample): each hand of the copy that stands exactly where a hand of
 * the original stands, in the same state (an overlap by chance since the copy's fists have their own seed).
 */
async function sampleBaloreHands(emu, acc) {
  const ram = await dbtRam(emu);
  if (ram.state !== 1 || !ram.orig || !ram.copy) return;
  const hands = (await slotList(emu)).filter((e) => e.update === DBT.hand);
  const orig = hands.filter((h) => h.owner === ram.orig);
  const copy = hands.filter((h) => h.owner === ram.copy);
  if (!orig.length || !copy.length) return;
  acc.samples++;
  for (const h of copy) {
    acc.copyHands++;
    if (orig.some((o) => o.x === h.x && o.y === h.y && o.state === h.state && o.sub === h.sub)) acc.onTop++;
  }
}

/**
 * Double Balore (stacked) after the fight run: both bodies up, the original's hands drew from the game's RNG, the
 * copy's from his own stream (DBTE_OWNSEED), and the copy's strikes at once are exactly the seed's (fistChoices).
 */
async function probeBalore(emu, env) {
  const ram = await dbtRam(emu);
  const fist = await dbtFistRam(emu);
  const bodies = (await slotList(emu)).filter((e) => e.update === DBT.update && e.hp > 0);
  const o = env.dbt;
  const modelAtOnce = o ? fistChoices(o.fistSeed, fist.draws.copy).filter(Boolean).length : null;
  const h = env.hands ?? { samples: 0, copyHands: 0, onTop: 0 };
  return {
    state: ram.stateText, bodies: bodies.length, hp: bodies.map((b) => b.hp), events: hex(ram.events), seed: o ? hex(o.fistSeed) : null, ownSeedOption: !!o?.ownSeed,
    draws: fist.draws, atOnce: fist.atOnce, modelAtOnce, merged: { frames: fist.mergeFrames, sprites: fist.mergeSprites, kept: fist.keptSprites },
    handsOnTop: { samples: h.samples, copyHands: h.copyHands, onTop: h.onTop, share: h.copyHands ? +(h.onTop / h.copyHands).toFixed(3) : null },
    ok: !!o && o.ownSeed && ram.state === 1 && bodies.length === 2 && (ram.events & DBT.events.ownSeed) !== 0 && fist.draws.orig >= 1 && fist.draws.copy >= 1 && fist.atOnce.copy === modelAtOnce,
  };
}

/**
 * Death phase 2 (double and +25 % speed) after the fight run: no extra update during his first form (the fight run),
 * then his first form beaten (HP 1, the bot hits it) and both Deaths in the second form with their own two scythe
 * ends; then 480 frames: each Death's extra updates on k of 8 eligible game frames (the module's xBody counter).
 */
async function probeDeath(emu, env) {
  const o = env.dp ?? { double: false, speed: false, pattern: 0 };
  const out = { double: o.double, speed: o.speed, pattern: o.pattern };
  const r0 = await dpRam(emu);
  out.firstFormExtra = env.dpStart ? r0.xTotal - env.dpStart.xTotal : null;
  let c = await census(emu);
  const robe = c.robes[0];
  if (!robe) return { ...out, error: 'no first-form body', ok: false };
  await emu.write(robe.addr + 0x34, 16, 1);
  const hit = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.update === DP.robe) ?? null,
    done: async (es) => es.some((e) => e.update === DP.update && e.uid !== DP.uid && e.state === 2),
    maxFrames: 3000,
  });
  await emu.keys('none');
  out.transformAfter = hit.frames;
  if (!hit.done) return { ...out, error: 'his first-form body did not fall', ok: false };
  const want = o.double ? 2 : 1;
  let f = 0;
  for (; f < 900; f += 2) {
    ran(await emu.run(2), 'transformation');
    c = await census(emu);
    if (c.bodies.length >= want && c.bodies.every((b) => b.state >= 3)) break;
  }
  out.secondFormAfter = f;
  await toughen(emu);
  c = await census(emu);
  out.bodies = c.bodies.map((b) => ({ uid: b.uid, state: b.state, hp: b.hp, scythes: c.linked(DP.scythe, b).length }));
  const ra = await dpRam(emu);
  let fc = await emu.read(AOS.frameCounter, 32);
  let game = 0;
  let eligible = 0;
  for (let i = 0; i < 480; i++) {
    ran(await emu.run(1), 'second form');
    const fc1 = await emu.read(AOS.frameCounter, 32);
    const g = (fc1 - fc) >>> 0;
    fc = fc1;
    game += g;
    if ((await emu.read(BOSS_GATES, 8)) & 0x80) eligible += g;
  }
  const rb = await dpRam(emu);
  c = await census(emu);
  const k = popcount(o.pattern);
  const xBody = (rb.xBody - ra.xBody + 0x10000) & 0xffff;
  const expect = o.speed ? ((eligible * k) / 8) * want : 0;
  out.rate = { frames: 480, game, eligible, xBody, xPart: (rb.xPart - ra.xPart + 0x10000) & 0xffff, expect: +expect.toFixed(1), bodiesAfter: c.bodies.length };
  out.ok =
    out.firstFormExtra === 0 &&
    out.bodies.length === want &&
    out.bodies.every((b) => b.state >= 3 && b.scythes === 2) &&
    c.bodies.length === want &&
    (o.speed ? Math.abs(xBody - expect) <= 2 * want + 2 : xBody === 0);
  return out;
}

/**
 * Death phase 2: sickles after the fight run: his first form beaten (HP 1, the bot hits it), then 480 frames of the
 * second form: the module's sickle state (DP_SK_RAM: status "tiles loaded", its OBJ slot) and the sickles it made
 * against the rate (one every skMask + 1 frames; frames in hit-stop or with the gate shut make none).
 */
async function probeDeathSickles(emu, env) {
  const rate = (env.dp?.skMask ?? 0) + 1;
  const out = { rate };
  let c = await census(emu);
  const robe = c.robes[0];
  if (!robe) return { ...out, error: 'no first-form body', ok: false };
  await emu.write(robe.addr + 0x34, 16, 1);
  const hit = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.update === DP.robe) ?? null,
    done: async (es) => es.some((e) => e.update === DP.update && e.state === 2),
    maxFrames: 3000,
  });
  await emu.keys('none');
  out.transformAfter = hit.frames;
  if (!hit.done) return { ...out, error: 'his first-form body did not fall', ok: false };
  let f = 0;
  for (; f < 900; f += 2) {
    ran(await emu.run(2), 'transformation');
    c = await census(emu);
    if (c.bodies.length && c.bodies.every((b) => b.state >= 3)) break;
  }
  out.secondFormAfter = f;
  await toughen(emu);
  const r0 = await emu.readBytes(SK.ram, 4);
  ran(await emu.run(480), 'second form');
  const r1 = await emu.readBytes(SK.ram, 4);
  out.status = r1[2];
  out.statusText = SK.status[r1[2]] ?? String(r1[2]);
  out.tileSlot = r1[1];
  out.made = (r1[3] - r0[3] + 256) & 255;
  out.expect = Math.floor(480 / rate);
  out.ok = c.bodies.length > 0 && r1[2] === 1 && out.made >= Math.floor(out.expect * 0.7) && out.made <= out.expect + 1;
  return out;
}

/**
 * Graham's first form after the fight run, at least `frames` frames and then on, up to `maxFrames`, until both kinds of
 * his attack were seen: in state 6 sub-state 3 (0x080D4686) he picks the orb attack 6.4 (the delay after it is what
 * `delaysAfterShot` reads) when Rand() & 1 is 0, else a fireball attack (6.5 / 6.6, the fireballs counted here), so a
 * fixed 900 frames can hold one kind only (2026-10-24, all-cs2026-qf: his three choices in the 900 frames were all orb
 * attacks, the fourth a fireball attack, its first fireball 956 frames in; about 256 frames per choice), then 60
 * frames more, so a fireball seen late is watched in flight (curving or straight) and not judged on one frame. Kaizo Graham
 * (fusecv's final version) waits 8 frames after a shot and his fireballs curve,
 * and his final-form speed has given no extra update yet; without Kaizo Graham the delay is the vanilla 0x40 (as
 * kaizoGraham-smoke.mjs grahamChecks: at least 0x30) and his fireballs fly straight (Graham always faster's extra
 * updates are reported).
 */
async function probeGraham(emu, env, frames = 900, maxFrames = 3600) {
  const sp0 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  const delays = [];
  const seen = new Set();
  let orbs = 0;
  let curving = 0;
  let prev = null;
  let bothAt = -1; // the frame both attack kinds had been seen
  let i = 0;
  for (; i < frames || (i < maxFrames && (bothAt < 0 || i < bothAt + 60)); i++) {
    if (bothAt < 0 && delays.length > 0 && orbs > 0) bothAt = i;
    await emu.keys(i % 90 < 8 ? 'A' : 'none');
    ran(await emu.run(1), 'Graham phase 1');
    const es = await slotList(emu);
    const f1 = es.find((e) => e.update === GRAHAM_FORM1);
    if (f1) {
      if (prev && prev.state === 6 && f1.state === 6 && prev.sub === 4 && f1.sub === 8) delays.push(f1.b0d);
      prev = f1;
    }
    for (const e of es) {
      if (e.update === GRAHAM_P1_ORB && e.w14 !== 0 && e.state === 2) {
        if (!seen.has(e.slot)) {
          seen.add(e.slot);
          orbs++;
        }
        if (e.vy !== 0 || e.ay !== 0) curving++;
      } else seen.delete(e.slot);
    }
  }
  await emu.keys('none');
  const sp1 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  const bossExtra = (sp1.bossExtra - sp0.bossExtra) & 0xffff;
  const out = { kaizo: env.kaizo, kaizoSidecar: env.kaizoSidecar, frames: i, minFrames: frames, delaysAfterShot: delays, orbs, curvingOrbFrames: curving, bossExtra };
  const sidecarAgrees = env.kaizoSidecar === null || env.kaizoSidecar === undefined || env.kaizoSidecar === env.kaizo;
  const bothSeen = orbs > 0 && delays.length > 0;
  out.ok = sidecarAgrees && bothSeen && (env.kaizo ? delays.every((d) => d <= 8) && curving > 0 && bossExtra === 0 : delays.every((d) => d >= 0x30) && curving === 0);
  return out;
}

/**
 * Checks after the fight run that the event-driven mods still work with everything else on: the Julius twin at the
 * threshold, the desperation snake below it, the copy Headhunter present, a weapon grant (mailbox fakeKill); and
 * the newer switches (Double Balore (stacked), Death phase 2: sickles (or the retired double / +25 %), Kaizo Graham).
 */
async function probe(emu, id, enemyId, first, hooks, env = {}) {
  const out = {};
  if (first) {
    const g0 = await emu.read(0x0203f351, 8);
    const mb = await mailbox(emu, 'fakeKill', {});
    // the grant waits for a safe frame (no forced input: Legion's long intro, for example, forces input for ~1000 frames)
    let waited = 0;
    while (waited < 2400 && (await emu.read(0x0203f351, 8)) === g0) {
      await emu.run(30);
      waited += 30;
    }
    const g1 = await emu.read(0x0203f351, 8);
    out.weaponGrant = { consumed: mb.consumed, before: g0, after: g1, waited, ok: g1 === ((g0 + 1) & 255) };
    // the gym's B / mailbox toggle: every other hook off (the core's hook-off mask), then on again
    const speed = async () => (await emu.readBytes(0x0203f314, 8)).reduce((a, x) => a + x, 0);
    const t1 = await mailbox(emu, 'toggle', { arg0: 0 });
    await emu.run(30);
    const offMask = await emu.read(0x0203f00a, 16);
    const s0 = await speed();
    await emu.run(60);
    const s1 = await speed();
    const t2 = await mailbox(emu, 'toggle', { arg0: 0 });
    await emu.run(30);
    const onMask = await emu.read(0x0203f00a, 16);
    out.hooksOff = { consumed: t1.consumed && t2.consumed, offMask, onMask, hookOff: await emu.read(0x0203f024, 16), speedCountersStill: s0 === s1, ok: t1.consumed && t2.consumed && offMask === 1 && onMask === hooks && s0 === s1 };
  }
  if (id === 'julius') {
    // his Grand Cross is an entity with his enemy id too: never count it as a Julius
    const juliuses = async () => (await bossEntities(emu, enemyId)).filter((b) => b.update !== JULIUS_CROSS_UPDATE);
    const real = (await juliuses()).find((b) => b.hp > 0);
    if (real) await emu.write(entityAddr(real.slot) + 0x34, 16, 480);
    // since 2026-10-22 the twin does not join while his Grand Cross runs or is still due (480 HP is below his line
    // when he has not cast yet): up to his next decision plus the ~583-frame cross
    let waited = 0;
    let list = [];
    let phase = 0;
    while (waited < 1800) {
      await emu.run(30);
      waited += 30;
      list = await juliuses();
      phase = await emu.read(0x0203f280, 8);
      if (phase === 2 && list.length >= 2) break;
    }
    const gcDone = real ? ((await emu.read(entityAddr(real.slot) + 0x14, 8)) & 8) !== 0 : null;
    out.twin = { phase, juliuses: list.length, waited, gcDone, ok: phase === 2 && list.length >= 2 };
  }
  if (id === 'chaosCore') {
    // the pause menu bumps the core epoch (a call gap): Spiral DVD Chaos must keep the core's direction through it
    const dvd = async () => {
      const b = await emu.readBytes(0x0203f200, 0x10);
      return { epoch: b[0], core: b.readUInt32LE(4), dx: b.readInt8(8), dy: b.readInt8(9), bounces: b.readUInt16LE(2) };
    };
    const a = await dvd();
    await emu.press('START', 2, 6);
    const paused = (await emu.status()).aos.menuState === 6;
    await emu.run(200);
    await emu.press('B', 2, 6);
    for (let i = 0; i < 30 && (await emu.status()).aos.menuState !== 1; i++) await emu.run(4);
    await emu.run(2);
    const b = await dvd();
    out.pause = { paused, before: a, after: b, ok: paused && b.epoch !== a.epoch && b.core === a.core && ((b.dx === a.dx && b.dy === a.dy) || b.bounces !== a.bounces) };
    const core = (await bossEntities(emu, enemyId)).find((b) => b.update === CHAOS_CORE_UPDATE && b.hp > 0);
    const s0 = await emu.read(0x0203f222, 8);
    if (core) await emu.write(entityAddr(core.slot) + 0x34, 16, 450);
    await emu.run(150);
    const s1 = await emu.read(0x0203f222, 8);
    out.snake = { spawnsBefore: s0, spawnsAfter: s1, last: await emu.read(0x0203f221, 8), ok: s1 === s0 + 1 };
  }
  if (id === 'headhunter') {
    const list = (await bossEntities(emu, enemyId)).filter((b) => b.hp > 0);
    out.copy = { alive: list.length, hp: list.map((b) => b.hp), ok: list.length >= 2 };
  }
  if (id === 'balore' && env.dbt) out.stackedBalore = await probeBalore(emu, env);
  if (id === 'death' && env.dp && (env.dp.double || env.dp.speed)) out.deathPhase2 = await probeDeath(emu, env);
  else if (id === 'death' && env.dp?.skMask) out.deathSickles = await probeDeathSickles(emu, env);
  if (id === 'graham') out.graham = await probeGraham(emu, env);
  return out;
}

/**
 * Lag over a fight's sampling chunks (2026-10-22): per chunk the emulated frames minus the game's frame-counter
 * increments (0x02000000; a frame whose game loop overruns does not count), summed. Reported, not a pass criterion.
 */
export function fightLag(samples) {
  let frames = 0;
  let lagFrames = 0;
  for (let i = 1; i < samples.length; i++) {
    const de = samples[i].frame - samples[i - 1].frame;
    const dg = (samples[i].fc - samples[i - 1].fc) >>> 0;
    if (!(de > 0) || samples[i].fc === undefined) continue;
    frames += de;
    lagFrames += Math.max(0, de - dg);
  }
  return { frames, lagFrames, percent: frames ? +((100 * lagFrames) / frames).toFixed(1) : null };
}

/** A snapshot of the DiamondSoul RAM: core heartbeat and the modules' harness counters. */
async function dsSnapshot(emu) {
  const b = await emu.readBytes(DS, 0x380);
  const c = await emu.readBytes(0x0203f7f0, 16);
  const u16 = (o) => b.readUInt16LE(o);
  const u32 = (o) => b.readUInt32LE(o);
  return {
    magic: b.toString('latin1', 0, 4),
    canary: [0, 4, 8, 12].map((o) => c.readUInt32LE(o)),
    epoch: b[0x05],
    ingame: b[0x07],
    hookMask: u16(0x0a),
    ticks: u32(0x1c),
    hookOff: u16(0x24),
    boss: { bit: b[0x44], id: b[0x45], gates: b[0x46], armed: u16(0x48) },
    roomEffects: { mode: b[0x101], active: b[0x102], frames: u32(0x124), bounces: u16(0x128) },
    dvd: { bounces: u16(0x202), moved: u32(0x218), cores: b[0x21c] },
    snake: { last: b[0x221], spawns: b[0x222] },
    swarm: { state: b[0x240], kind: b[0x243], alive: b[0x250], peak: b[0x251], born: u16(0x25e) },
    headhunter: [...b.subarray(0x260, 0x270)].map((x) => x.toString(16).padStart(2, '0')).join(''),
    julius: { phase: b[0x280], status: b[0x281], holds: u16(0x28e) },
    speed: { extra: u32(0x314), skip: u32(0x318), bossExtra: u16(0x31c), bossSkip: u16(0x31e) },
    weapon: { last: b[0x350], grants: b[0x351] },
  };
}

export async function runAllSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runAllSmoke', args: opts }, () => runAllSmokeLive(opts));
}

async function runAllSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const out = path.resolve(opts.out || path.dirname(rom));
  const fightFrames = Number(opts.fightFrames ?? opts['fight-frames'] ?? EMU_FULL.allFightFrames);
  // the quick emulator tier (tools/emu/tier.mjs; inner loop only): each fight at most 600 frames (Balore and Headhunter
  // keep their budget), stopping early once every installed hook was called in one frame and the last 4 samples were clean.
  // The full tier runs every fight's whole budget.
  const quick = emuTier() === 'quick';
  const tierSet = emuTierSettings();
  const romBytes = new Uint8Array(fs.readFileSync(rom));
  const hooks = installedHooks(romBytes);
  // the newer switches' option blocks, read only when their module's frame hook is installed (10 Double Balore
  // (stacked), 13 Death phase 2); Kaizo Graham from the ROM itself (his stub; the sidecar of diamond-all-roms.mjs
  // says `kaizo` too, ruleset-roms.mjs's does not)
  const meta = readMeta(rom);
  const env = {
    kaizo: kaizoLinked(romBytes),
    kaizoSidecar: meta?.kaizo ?? null,
    dbt: hooks & (1 << 10) ? readDbtOptions(rom) : null,
    dp: hooks & (1 << 13) ? readDpOptions(rom) : null,
  };
  const perTarget = new Map();
  const sample = async (emu, rec, ctx) => {
    const limit = ctx.limit ?? fightFrames;
    let s = perTarget.get(ctx.id);
    if (!s) perTarget.set(ctx.id, (s = { samples: [], problems: [], mid: null }));
    if (ctx.done === 0) {
      // harness only: one hit above the loadout's max HP gets past god mode (Fuse's random enemy stats, no levelling)
      await emu.write(0x0201327e, 16, 9999);
      if (ctx.id === 'balore') s.approach = await approach(emu, ctx.dir);
      if (ctx.id === 'death' && env.dp) s.dpStart = await dpRam(emu);
    }
    if (ctx.id === 'balore' && env.dbt) await sampleBaloreHands(emu, (s.hands ??= { samples: 0, copyHands: 0, onTop: 0 }));
    await emu.write(0x0201327a, 16, 9999);
    const st = await emu.status();
    const snap = await dsSnapshot(emu);
    const prev = s.samples.at(-1);
    const problemsBefore = s.problems.length;
    s.samples.push({ done: ctx.done, frame: st.frame, fc: st.aos.fc, menuState: st.aos.menuState, bossFight: st.aos.bossFight, slots: st.aos.slots, ...snap });
    if (snap.magic !== 'DSOL') s.problems.push(`${ctx.done}: magic ${JSON.stringify(snap.magic)}`);
    if (snap.canary.some((w, i) => w !== CANARY[i])) s.problems.push(`${ctx.done}: canary ${snap.canary.map((w) => hex(w)).join(' ')}`);
    if (prev) {
      const ran = snap.ticks - prev.ticks;
      // (the dispatcher pauses while the game freezes entities: hit-stop, soul-get box, boss-intro freeze, pause)
      s.minTicksPerChunk = Math.min(s.minTicksPerChunk ?? Infinity, ran);
    }
    if (snap.ingame && snap.hookMask !== 0 && snap.hookMask !== hooks) s.problems.push(`${ctx.done}: hook mask ${hex(snap.hookMask, 4)} != installed ${hex(hooks, 4)}`);
    if (snap.ingame && snap.hookMask === hooks) s.fullMaskSeen = (s.fullMaskSeen ?? 0) + 1;
    s.cleanRun = s.problems.length === problemsBefore ? (s.cleanRun ?? 0) + 1 : 0;
    const early = quick && !!tierSet.earlyStop && !tierSet.longFights.includes(ctx.id) && ctx.done > 0 && ctx.done < limit && (s.fullMaskSeen ?? 0) > 0 && s.cleanRun >= tierSet.earlyStop.cleanSamples;
    if (!s.mid && (ctx.done >= limit / 2 || early)) s.mid = await ctx.shot('3a-midfight');
    if (ctx.done >= limit || early) {
      s.ran = ctx.done;
      if (early) s.earlyStop = true;
      s.probes = await probe(emu, ctx.id, ctx.enemyId, perTarget.size === 1, hooks, { ...env, dpStart: s.dpStart, hands: s.hands });
      for (const [k, v] of Object.entries(s.probes)) if (!v.ok) s.problems.push(`probe ${k}: ${JSON.stringify(v)}`);
      await ctx.shot('3b-probed');
      if (early) return 'stop';
    }
    return undefined;
  };
  const report = await runGymMatrix({ rom, out, targets: opts.targets, tier: opts.tier, 'fight-frames': fightFrames, 'fight-chunk': 150, sample, ...(quick ? { fightFramesFor: (id) => fightBudget(id, fightFrames) } : {}) });
  for (const t of report.targets) {
    const s = perTarget.get(t.id) ?? { samples: [], problems: ['the fight never ran'] };
    if (!s.fullMaskSeen) s.problems.push('every installed hook was never called in one frame');
    const ticks = s.samples.length > 1 ? s.samples.at(-1).ticks - s.samples[0].ticks : 0;
    const ran = quick ? (s.ran ?? fightFrames) : fightFrames;
    if (ticks < ran / 2) s.problems.push(`the core ran only ${ticks} of ${ran} fight frames`);
    t.ds = {
      ok: s.problems.length === 0,
      problems: s.problems,
      fullMaskSamples: s.fullMaskSeen ?? 0,
      minTicksPerChunk: s.minTicksPerChunk ?? null,
      ticks: s.samples.length > 1 ? s.samples.at(-1).ticks - s.samples[0].ticks : 0,
      probes: s.probes ?? {},
      first: s.samples[0] ?? null,
      last: s.samples.at(-1) ?? null,
      maxSlots: s.samples.reduce((m, x) => Math.max(m, x.slots?.room ?? 0), 0),
      lag: fightLag(s.samples),
    };
    t.mid = s.mid;
    // the probes lowered Julius's / the core's HP below the gym's test HP (or beat Death's first form), so the
    // matrix's "boss to test HP" step (it only lowers HP) finds nothing to change: that is expected here
    if (!t.pass && !t.error && (s.probes?.twin || s.probes?.snake || s.probes?.deathPhase2 || s.probes?.deathSickles) && t.bossHp?.consumed && t.bossHp.result === 7) {
      t.pass = !!(t.arrivedOk && t.fight?.fight && (t.boss ?? []).some((b) => b.hp > 0) && !t.after?.fail);
      t.bossHpNote = 'HP already below the test HP after the probe';
    }
    if (s.approach !== undefined) t.ds.approachFrames = s.approach;
    if (quick) t.ds.quick = { budget: fightBudget(t.id, fightFrames), ran: s.ran ?? null, earlyStop: !!s.earlyStop };
  }
  report.pass = report.targets.length > 0 && report.targets.every((t) => t.pass) && report.emulator?.result === 'ok';
  report.hooks = hooks;
  report.fightFrames = fightFrames;
  if (quick) report.emuTier = 'quick';
  report.pass = report.pass && report.targets.every((t) => t.ds.ok);
  const mids = report.targets.map((t) => t.mid).filter(Boolean);
  if (mids.length) report.montage = montage(path.join(out, `${name}-montage.png`), mids, 4);
  return report;
}

/** The one-line summary of one ROM's report (printed per ROM, and the entries of all-smoke.json with `report`). */
export function smokeLine(rom, r, seconds) {
  return {
    rom: path.basename(rom), crc32: r.crc32, pass: r.pass, seconds, hooks: hex(r.hooks, 4), emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots },
    montage: r.montage,
    targets: r.targets.map((t) => ({
      id: t.id, pass: t.pass, error: t.error, ds: t.ds.ok ? 'ok' : t.ds.problems, room: t.arrived && `${t.arrived.area}:${t.arrived.roomIdx}`, level: t.arrived?.level,
      fightAfter: t.fight?.frames, boss: (t.boss ?? []).map((b) => `${b.slot}:${b.hp}`).join(' '), maxSlots: t.ds.maxSlots,
      probes: t.ds.probes,
      last: t.ds.last && { rm: t.ds.last.roomEffects, swarm: t.ds.last.swarm, speed: t.ds.last.speed, dvd: t.ds.last.dvd, snake: t.ds.last.snake, julius: t.ds.last.julius },
    })),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) args[k] = true;
    else {
      args[k] = v;
      i++;
    }
  }
  const roms = args.rom ? [path.resolve(args.rom)] : fs.readdirSync(path.resolve(args.dir || '.')).filter((f) => /^all-.*\.gba$/i.test(f)).map((f) => path.resolve(args.dir || '.', f));
  (async () => {
    const dir = path.resolve(args.out || (args.rom ? path.dirname(path.resolve(args.rom)) : args.dir || '.'));
    const jobs = jobsOption(args.jobs);
    let all = [];
    if (jobs > 1 && roms.length > 1) {
      // --jobs N: one process per ROM (its own runner and emu slot), N at once; lines in the order they finish,
      // all-smoke.json in ROM order (docs/speedup/PLAN.md rank 8)
      const tmp = fs.mkdtempSync(path.join(dir, '.jobs-'));
      const pass = Object.entries(args).filter(([k]) => !['rom', 'dir', 'jobs', 'result', 'out'].includes(k)).flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, String(v)]));
      const res = await runJobs(roms.map((rom) => ({
        id: path.basename(rom, '.gba'), script: fileURLToPath(import.meta.url),
        args: ['--rom', rom, '--out', args.out || path.dirname(rom), '--result', path.join(tmp, `${path.basename(rom, '.gba')}.json`), ...pass],
        result: path.join(tmp, `${path.basename(rom, '.gba')}.json`),
      })), { concurrency: jobs, logDir: path.join(dir, 'logs'), onDone: (r) => console.log(JSON.stringify(r.result ? { ...r.result, report: undefined } : { rom: `${r.id}.gba`, pass: false, error: `job exited ${r.code}; log ${r.log}` })) });
      all = res.map((r) => r.result ?? { rom: `${r.id}.gba`, pass: false, error: `job exited ${r.code}; log ${r.log}` });
      fs.rmSync(tmp, { recursive: true, force: true });
    } else {
      for (const rom of roms) {
        const t0 = Date.now();
        const r = await runAllSmoke({ ...args, rom, out: args.out || path.dirname(rom) });
        const line = smokeLine(rom, r, Math.round((Date.now() - t0) / 1000));
        console.log(JSON.stringify(line));
        all.push({ ...line, report: r });
      }
    }
    if (args.result) fs.writeFileSync(path.resolve(args.result), JSON.stringify(all[0] ?? null, null, 1));
    else fs.writeFileSync(path.join(dir, 'all-smoke.json'), JSON.stringify(all, null, 1));
    process.exitCode = all.length && all.every((x) => x.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
