#!/usr/bin/env node
// tools/emu/scripts/kaizoGraham-smoke.mjs - Kaizo Graham and the relink adapter in the window-free emulator
// (tools/emu). ROMs come from kaizoGraham-roms.mjs. docs/DIAMONDSOUL.md "Kaizo Graham", docs/EMULATOR-TESTS.md.
//
//   node tools/emu/scripts/kaizoGraham-smoke.mjs <graham|final|sdk|all> --roms <dir> [--out <dir>] [--json <file>]
//        [--names kg-base,kg-final] [--p1 N] [--p2 N] [--kill N] [--final N]
//
// graham  kg-base, kg-final, kg-phase2, kg-cs2026, kg-preserve (or --names): gym to Graham (late loadout, god mode),
//         into the fight; phase 1 for --p1 frames (1500): the first form's delay after a shot before it teleports
//         (byte +0x0D when its state 6 goes from sub-state 4 to 8: vanilla 0x40, Kaizo 8) and the vertical motion of
//         its fireballs (update 0x080D50E1, +0x14 != 0: vel/acc y at +0x4C/+0x54, vanilla 0); then the gym's test HP
//         and a bot until the first form starts its fireball phase (state 0xE0, fusecv's "Graham 2"); when the bot
//         has not landed the last hit after 3000 frames (Kaizo Graham lands for a few frames only), the phase is
//         started the way the form's own update does (state 0xE0, sub-state 0; reported as phase2Forced). Then --p2
//         frames (1800) of it: every spinning fireball (update 0x080D5455) as it appears, grouped into volleys by frame
//         (size, frame, spin +0x2C, spread speed +0x30). Pass (Kaizo): no emulator failure; phase 1 delays of 8 and
//         curving fireballs (final version), vanilla ones (phase-2-only version); phase 2 volleys of 3-6 with varied
//         spread speeds and a faster volley of 3-4 about 40 frames after each one; kg-base keeps the vanilla patterns.
//         Then --kill frames (4000; 0 skips) of test HP and the bot: whether his second form came and whether he was
//         beaten is reported (info), not required: the bot does not beat the second form reliably even on kg-base.
// final   kg-nospeed and kg-final (the final-form speed, 2026-10-20): see runFinal below. Pass: no extra update before
//         the final form or after its killing blow; in the final form 5/20 extra updates per sped part-frame and the
//         attack director's timed sub-states shortened by 1.25; phases 1 and 2 exactly like kg-nospeed; the defeat.
// sdk     sdk-qol, sdk-probe, sdk-rotate, sdk-all: boot, title, new game, control, 1200 frames walking; the probe's call
//         counter (0x0203F7E0) and the music id the sound function stores (0x030020DA, ids <= 0x2D). Pass: no
//         emulator failure; the probe counts every call and the music ids equal the QoL-only ROM's (its thunk runs the
//         vanilla function); with sound_play_rotate each music id is the SDK's rotation of the game's uptime
//         (music_ids[(uptime >> 12) % 32]).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl } from './aos-flow.mjs';
import { mailbox } from './gym-matrix.mjs';
import { enterFight, gymTo } from './roomEffects-lib.mjs';
import { SPD_RAM, decodeSpeedRam, montage, safeOutDir } from './enemySpeed-lib.mjs';
import { PROBE_COUNTER } from './kaizoGraham-roms.mjs';

const ROOM_SLOT0 = 0x020012d0;
const ROOM_SLOTS = 0x2e;
const ENTITY = 0x84;
const FORM1 = 0x080d42a9;
const P1_ORB = 0x080d50e1;
const P2_ORB = 0x080d5455;
const MUSIC_ID = 0x030020da;
/** sound_play_rotate.c: music_ids[] */
export const SDK_MUSIC_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 0x1f, 0x20, 0x21, 0x23];
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/** Room entities, raw fields this script needs. */
function slots(buf) {
  const out = [];
  for (let i = 0; i < ROOM_SLOTS; i++) {
    const o = i * ENTITY;
    const update = buf.readUInt32LE(o);
    if (!update) continue;
    out.push({
      slot: 0x1b + i,
      update,
      state: buf[o + 0x0a],
      sub: buf[o + 0x0b],
      b0c: buf[o + 0x0c],
      b0d: buf[o + 0x0d],
      w14: buf.readUInt32LE(o + 0x14),
      spin: buf.readInt32LE(o + 0x2c),
      varA: buf.readUInt16LE(o + 0x30),
      hp: buf.readInt16LE(o + 0x34),
      id: buf[o + 0x36],
      x: buf.readInt32LE(o + 0x40) >> 16,
      vy: buf.readInt32LE(o + 0x4c),
      ay: buf.readInt32LE(o + 0x54),
    });
  }
  return out;
}

async function frame(emu, keys) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'frame');
  return { a: r.status.aos, ents: slots(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY)) };
}

// ================================================================================================ graham
export async function runGraham(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runGraham', args: opts }, () => runGrahamLive(opts));
}

async function runGrahamLive({ roms, out, names = ['kg-base', 'kg-final', 'kg-phase2', 'kg-cs2026', 'kg-preserve'], p1 = 1500, p2 = 1800, kill = 4000 }) {
  const report = { part: 'graham', p1, p2, kill, runs: [] };
  for (const n of names) {
    const file = path.join(roms, `${n}.gba`);
    if (!fs.existsSync(file)) continue;
    const meta = JSON.parse(fs.readFileSync(file.replace(/\.gba$/i, '.json'), 'utf8'));
    const emu = await AosEmu.start({ rom: file, outDir: out });
    const rec = { rom: n, crc32: emu.ready.crc32, screenshots: [] };
    const shot = async (label) => {
      const f = `${n}-${label}.png`;
      await emu.screenshot(f);
      rec.screenshots.push(emu.out(f));
    };
    try {
      await newGameToControl(emu, { reuse: true });
      await emu.saveState(`${n}-control.state`);
      const g = await gymTo(emu, `${n}-control.state`, 'graham', meta, { tier: 2, god: true });
      rec.arrived = g.target.room;
      const f = await enterFight(emu, g, 'graham');
      if (!f.fight) throw new Error('the fight did not start');
      rec.introFrames = f.frames;
      await shot('1-fight');
      // ---------------------------------------------------------------- phase 1
      const p1rec = { delaysAfterShot: [], orbs: 0, orbsMovingVertically: 0, maxAbsVy: 0, maxAbsAy: 0, form1States: {} };
      let prev = null;
      const seenOrb = new Set();
      for (let i = 0; i < p1; i++) {
        const keys = i % 90 < 8 ? 'A' : 'none';
        const s = await frame(emu, keys);
        const f1 = s.ents.find((e) => e.update === FORM1);
        if (f1) {
          p1rec.form1States[hex(f1.state, 2)] = (p1rec.form1States[hex(f1.state, 2)] ?? 0) + 1;
          if (prev && prev.state === 6 && f1.state === 6 && prev.sub === 4 && f1.sub === 8) p1rec.delaysAfterShot.push(f1.b0d);
          prev = f1;
        }
        for (const o of s.ents.filter((e) => e.update === P1_ORB && e.w14 !== 0 && e.state === 2)) {
          const key = `${o.slot}`;
          if (!seenOrb.has(key)) {
            seenOrb.add(key);
            p1rec.orbs++;
          }
          if (o.vy !== 0 || o.ay !== 0) p1rec.orbsMovingVertically++;
          p1rec.maxAbsVy = Math.max(p1rec.maxAbsVy, Math.abs(o.vy));
          p1rec.maxAbsAy = Math.max(p1rec.maxAbsAy, Math.abs(o.ay));
        }
        for (const o of s.ents) if (o.update !== P1_ORB || o.state !== 2) seenOrb.delete(`${o.slot}`);
        if (i === 600) await shot('2-phase1');
      }
      rec.phase1 = p1rec;
      // ---------------------------------------------------------------- to the fireball phase
      const toP2 = { bossHpSent: 0, frames: 0, reached: false };
      await mailbox(emu, 'bossHp', { arg1: 1 });
      toP2.bossHpSent++;
      let tx = null;
      let lastHp = 0;
      for (let n2 = 0; n2 < 3000; n2++) {
        const st = emu.lastStatus.aos;
        let keys = 'none';
        if (st.menuState === 6) keys = n2 % 20 < 4 ? 'B' : 'none';
        else if (!inControl(st)) keys = n2 % 12 < 2 ? 'A' : 'none';
        else {
          const px = st.player.x;
          const dir = tx == null ? null : tx < px ? 'LEFT' : 'RIGHT';
          const k = [];
          // stay under him (he lands where he hovered, and can be hit only on the ground, state 6), face him (a tap
          // of the direction turns Soma) and keep swinging, with a jump attack now and then
          if (dir && (Math.abs(tx - px) > 10 || n2 % 16 < 2)) k.push(dir);
          if (n2 % 8 >= 3 && n2 % 8 < 6) k.push('B');
          if (n2 % 96 >= 70 && n2 % 96 < 80) k.push('A');
          keys = k.length ? k.join('+') : 'none';
        }
        const s = await frame(emu, keys);
        const f1 = s.ents.find((e) => e.update === FORM1);
        if (f1) tx = f1.x;
        toP2.frames = n2;
        if (n2 % 300 === 0) (toP2.trace ??= []).push({ n: n2, soma: [s.a.player.x, s.a.player.y], control: inControl(s.a), lock: s.a.inputLock, menu: s.a.menuState, f1: f1 ? { state: hex(f1.state, 2), sub: f1.sub, hp: f1.hp, x: f1.x } : null });
        if (f1 && f1.state === 0xe0) {
          toP2.reached = true;
          break;
        }
        if (f1 && f1.hp > 1 && n2 - lastHp > 120 && inControl(s.a)) {
          await mailbox(emu, 'bossHp', { arg1: 1 });
          toP2.bossHpSent++;
          lastHp = n2;
        }
      }
      await emu.keys('none');
      if (!toP2.reached) {
        // the bot did not land the last hit (it depends on where he lands): start the fireball phase the way the
        // first form's own update does when it is beaten (0x080D456A: state 0xE0, sub-state 0, +0x0C 0); the
        // phase-2 patterns are what this part checks
        // ... once he stands on the ground (state 6: visible; during his hover, state 3, he is not drawn)
        for (let k = 0; k < 900; k++) {
          const s = await frame(emu, 'none');
          if (s.ents.some((e) => e.update === FORM1 && e.state === 6)) break;
        }
        const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
        for (let i = 0; i < ROOM_SLOTS; i++) {
          if (buf.readUInt32LE(i * ENTITY) !== FORM1) continue;
          const at = ROOM_SLOT0 + i * ENTITY;
          await emu.write(at + 0x0c, 8, 0);
          await emu.write(at + 0x0b, 8, 0);
          await emu.write(at + 0x0a, 8, 0xe0);
          toP2.forced = true;
          toP2.reached = true;
        }
      }
      rec.toPhase2 = toP2;
      if (!toP2.reached) throw new Error('the fireball phase did not start');
      // ---------------------------------------------------------------- phase 2 (fireball phase)
      const volleys = [];
      const live = new Map(); // slot -> update
      const p2shots = [];
      for (let i = 0; i < p2; i++) {
        const keys = i % 120 < 6 ? 'A' : 'none';
        const s = await frame(emu, keys);
        const born = [];
        for (const e of s.ents) {
          if (e.update === P2_ORB && live.get(e.slot) !== P2_ORB) born.push(e);
        }
        live.clear();
        for (const e of s.ents) live.set(e.slot, e.update);
        if (born.length) volleys.push({ frame: i, size: born.length, varA: born.map((b) => b.varA), spin: born.map((b) => b.spin) });
        if (i > 0 && i % 450 === 0) {
          const fn = `${n}-3-phase2-${i}.png`;
          await emu.screenshot(fn);
          p2shots.push(emu.out(fn));
          rec.screenshots.push(emu.out(fn));
        }
        const f1 = s.ents.find((e) => e.update === FORM1);
        if (!f1 || f1.state !== 0xe0) {
          rec.phase2EndedAt = i;
          rec.phase2EndState = f1 ? hex(f1.state, 2) : 'gone';
          break;
        }
      }
      rec.phase2 = {
        volleys: volleys.length,
        sizes: volleys.map((v) => v.size),
        frames: volleys.map((v) => v.frame),
        gaps: volleys.slice(1).map((v, k) => v.frame - volleys[k].frame),
        distinctSpreadSpeeds: new Set(volleys.flatMap((v) => v.varA)).size,
        spreadSpeedRange: volleys.length ? [Math.min(...volleys.flatMap((v) => v.varA)), Math.max(...volleys.flatMap((v) => v.varA))].map((x) => hex(x, 4)) : null,
        distinctSpins: new Set(volleys.flatMap((v) => v.spin)).size,
      };
      if (p2shots.length) rec.montage = montage(emu.out(`${n}-phase2-montage.png`), p2shots, { scale: 1 });
      // ---------------------------------------------------------------- the kill (test HP and the bot)
      if (kill > 0) rec.kill = await killGraham(emu, { maxFrames: kill, shot });
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
    }
    rec.checks = grahamChecks(n, rec);
    // reported, not required: the bot does not beat Graham's second form reliably, not even on kg-base
    rec.info = { secondFormReached: !!rec.kill?.forms?.['0x080D32F9'], defeated: rec.kill?.flagFrame != null, phase2Forced: !!rec.toPhase2?.forced };
    rec.pass = Object.values(rec.checks).every(Boolean);
    report.runs.push(rec);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

const GRAHAM_FORMS = [FORM1, 0x080d32f9];
/**
 * After the fireball phase: the gym's test HP (re-sent whenever a form has more) and a bot that stays under the
 * fighting form and swings, until BossFlags bit 0 (Graham beaten) and 300 frames more. Records the forms seen and
 * the frame of the flag.
 */
async function killGraham(emu, { maxFrames = 9000, shot }) {
  const ev = { bossHpSent: 0, flagFrame: null, framesRun: 0, forms: {} };
  await mailbox(emu, 'bossHp', { arg1: 1 });
  ev.bossHpSent++;
  let tx = null;
  let lastHp = 0;
  let n = 0;
  for (; n < maxFrames; n++) {
    const st = emu.lastStatus.aos;
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (ev.flagFrame === null) {
      const px = st.player.x;
      const dir = tx == null ? null : tx < px ? 'LEFT' : 'RIGHT';
      const k = [];
      if (dir && (Math.abs(tx - px) > (tx === 0 ? 28 : 10) || n % 16 < 2)) k.push(dir);
      if (n % 14 < 3) k.push('B');
      if (n % 64 >= 40 && n % 64 < 52) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await frame(emu, keys);
    const forms = s.ents.filter((e) => GRAHAM_FORMS.includes(e.update) && e.hp > 0);
    for (const f of forms) ev.forms[hex(f.update)] = Math.max(ev.forms[hex(f.update)] ?? 0, f.hp);
    // the first form: stay under it; the second form (it fills the screen): from the left edge, as the speed smoke's
    // Graham kill does
    if (forms.some((f) => f.update !== FORM1)) tx = 0;
    else if (forms.length) tx = forms[0].x;
    if (ev.flagFrame === null && forms.some((f) => f.hp > 1) && n - lastHp > 120 && inControl(s.a)) {
      await mailbox(emu, 'bossHp', { arg1: 1 });
      ev.bossHpSent++;
      lastHp = n;
    }
    if (ev.flagFrame === null && parseInt(s.a.bossFlags, 16) & 1) {
      ev.flagFrame = n;
      await shot('8-defeat');
    }
    if (ev.flagFrame !== null && n - ev.flagFrame >= 300) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  await shot('9-after');
  return ev;
}

/** Which patterns a ROM must show (see the header). */
export function grahamChecks(name, rec) {
  const kaizoP1 = /kg-(final|cs2026|preserve)/.test(name);
  const kaizoP2 = /kg-(final|phase2|cs2026|preserve)/.test(name);
  const p1 = rec.phase1;
  const p2 = rec.phase2;
  const c = {
    noEmulatorFailure: rec.emulator?.result === 'ok' && !rec.error,
    phase1Seen: !!p1 && p1.delaysAfterShot.length > 0 && p1.orbs > 0,
    phase2Seen: !!p2 && p2.volleys >= 4,
  };
  if (p1) {
    c.phase1Delays = kaizoP1 ? p1.delaysAfterShot.every((d) => d <= 8) : p1.delaysAfterShot.every((d) => d >= 0x30);
    c.phase1Fireballs = kaizoP1 ? p1.orbsMovingVertically > 0 : p1.orbsMovingVertically === 0;
  }
  if (p2) {
    const sizes = p2.sizes;
    if (kaizoP2) {
      c.phase2Sizes = sizes.every((s) => s >= 3 && s <= 6) && new Set(sizes).size > 1;
      // a faster volley of 3-4, 40 frames after each normal one (the timer 0xA0 counts down to 0x78; +-2 frames for
      // the volley that lands on a frozen frame)
      const fast = p2.gaps.map((g, k) => (g >= 38 && g <= 44 ? sizes[k + 1] : null)).filter((x) => x !== null);
      c.phase2FastVolley = fast.length >= 3 && fast.every((x) => x >= 3 && x <= 4);
      c.phase2SpreadSpeeds = p2.distinctSpreadSpeeds >= 4;
    } else {
      c.phase2Vanilla = new Set(sizes).size === 1 && p2.distinctSpreadSpeeds <= 1 && !p2.gaps.some((g) => g >= 38 && g <= 44);
    }
  }
  return c;
}

// ================================================================================================ final
const CORE = 0x080d5df5;
const BODY = 0x080d32f9;
const HEAD = 0x080d34fd;
const HANDS = 0x080d374d;
const DIRECTOR = 0x080d3b8d;
const FINAL_PARTS = [BODY, HEAD, HANDS, DIRECTOR];
/** The final form's attack director's two timed sub-states (vanilla: 71 and 129 frames, the same every cycle). */
const TIMED = ['2.0', '2.1'];

/** State changes of each tracked entity (key = slot:update): [frame, "state.sub"]. */
function trackStates(log, ents, i, updates) {
  for (const e of ents) {
    if (!updates.includes(e.update)) continue;
    const k = `${e.slot}:${hex(e.update)}`;
    const st = `${e.state.toString(16)}.${e.sub.toString(16)}`;
    const l = (log[k] ??= []);
    if (!l.length || l[l.length - 1][1] !== st) l.push([i, st]);
  }
}
/** Durations of the given "state.sub" segments, from a trackStates log (complete segments only). */
function durations(changes, keys) {
  const out = Object.fromEntries(keys.map((k) => [k, []]));
  for (let j = 1; j + 1 < changes.length; j++) if (keys.includes(changes[j][1])) out[changes[j][1]].push(changes[j + 1][0] - changes[j][0]);
  return out;
}
const mean = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null);
/** Every complete "state.sub" segment's durations of one entity's trackStates log. */
function segmentStats(changes) {
  const out = {};
  for (let j = 1; j + 1 < changes.length; j++) (out[changes[j][1]] ??= []).push(changes[j + 1][0] - changes[j][0]);
  return out;
}

/**
 * Kaizo Graham's final-form speed (part "final"): kg-nospeed (finalSpeed off) and kg-final (+25 %), the same inputs.
 * Gym to Graham (late loadout, god mode), into the fight; phase 1 for p1 frames (A every 90 frames); then the gym's
 * test HP and the phase-2 bot until his fireball phase (forced like part "graham" when the bot misses him for 3000
 * frames), p2 frames of it, then the bot until a hit there starts the transformation (state 5; forced, as the form's
 * damage callback 0x080D4CDE does, after 2400 frames), then until his final form fights (core 3.1, body state 1).
 * Then `final` frames with Soma idle (god mode), and the kill (test HP, jump attacks at the body) unless kill = 0.
 * Every frame: the speed module's counters (extra, boss extra), the states of the first form, the core and the final
 * form's parts. Pass (kg-final): no extra update in the intro, phase 1, phase 2, the transformation or after the
 * killing blow; in the final form the boss extra updates = 5/20 of the sped part-frames (+-2 %) and the attack
 * director's timed sub-states 2.0 / 2.1 last 1/1.25 of kg-nospeed's (+-1.5 frames); phases 1 and 2 play exactly like
 * kg-nospeed's (the same state changes on the same frames) and his defeat completes (BossFlags bit 0).
 */
export async function runFinal(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runFinal', args: opts }, () => runFinalLive(opts));
}

async function runFinalLive({ roms, out, names = ['kg-nospeed', 'kg-final'], p1 = 900, p2 = 600, final = 1800, kill = 3000 }) {
  const report = { part: 'final', p1, p2, final, kill, runs: [] };
  for (const n of names) {
    const file = path.join(roms, `${n}.gba`);
    if (!fs.existsSync(file)) continue;
    const meta = JSON.parse(fs.readFileSync(file.replace(/\.gba$/i, '.json'), 'utf8'));
    const emu = await AosEmu.start({ rom: file, outDir: out });
    const rec = { rom: n, crc32: emu.ready.crc32, screenshots: [], counters: {}, phase12: [] };
    const shot = async (label) => {
      const f = `${n}-final-${label}.png`;
      await emu.screenshot(f);
      rec.screenshots.push(emu.out(f));
    };
    let last = null;
    const spdDelta = async () => {
      const r = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
      const d = last ? { extra: (r.extra - last.extra) >>> 0, skip: (r.skip - last.skip) >>> 0, bossExtra: (r.bossExtra - last.bossExtra) & 0xffff } : { extra: 0, skip: 0, bossExtra: 0 };
      last = r;
      return d;
    };
    const count = (phase, d) => {
      const c = (rec.counters[phase] ??= { frames: 0, extra: 0, skip: 0, bossExtra: 0 });
      c.frames++;
      c.extra += d.extra;
      c.skip += d.skip;
      c.bossExtra += d.bossExtra;
    };
    const step = async (keys, phase) => {
      const s = await frame(emu, keys);
      count(phase, await spdDelta());
      return s;
    };
    try {
      await newGameToControl(emu, { reuse: true });
      await emu.saveState(`${n}-control.state`);
      const g = await gymTo(emu, `${n}-control.state`, 'graham', meta, { tier: 2, god: true });
      rec.arrived = g.target.room;
      await spdDelta();
      const f = await enterFight(emu, g, 'graham');
      count('intro', await spdDelta());
      rec.introFrames = f.frames;
      if (!f.fight) throw new Error('the fight did not start');
      await shot('1-phase1');
      // ---------------------------------------------------------------- phase 1
      const log1 = {};
      for (let i = 0; i < p1; i++) {
        const s = await step(i % 90 < 8 ? 'A' : 'none', 'phase1');
        trackStates(log1, s.ents, i, [FORM1, CORE]);
      }
      // ---------------------------------------------------------------- to the fireball phase (phase 2)
      await mailbox(emu, 'bossHp', { arg1: 1 });
      let tx = null;
      let lastHp = 0;
      const bot = (n2, st) => {
        if (st.menuState === 6) return n2 % 20 < 4 ? 'B' : 'none';
        if (!inControl(st)) return n2 % 12 < 2 ? 'A' : 'none';
        const px = st.player.x;
        const dir = tx == null ? null : tx < px ? 'LEFT' : 'RIGHT';
        const k = [];
        if (dir && (Math.abs(tx - px) > 10 || n2 % 16 < 2)) k.push(dir);
        if (n2 % 8 >= 3 && n2 % 8 < 6) k.push('B');
        if (n2 % 96 >= 70 && n2 % 96 < 80) k.push('A');
        return k.length ? k.join('+') : 'none';
      };
      const toP2 = { frames: 0, reached: false, forced: false };
      for (let n2 = 0; n2 < 3000; n2++) {
        const s = await step(bot(n2, emu.lastStatus.aos), 'toPhase2');
        trackStates(log1, s.ents, p1 + n2, [FORM1, CORE]);
        const f1 = s.ents.find((e) => e.update === FORM1);
        if (f1) tx = f1.x;
        toP2.frames = n2;
        if (f1 && f1.state === 0xe0) {
          toP2.reached = true;
          break;
        }
        if (f1 && f1.hp > 1 && n2 - lastHp > 120 && inControl(s.a)) {
          await mailbox(emu, 'bossHp', { arg1: 1 });
          lastHp = n2;
        }
      }
      if (!toP2.reached) {
        for (let k = 0; k < 900; k++) {
          const s = await step('none', 'toPhase2');
          if (s.ents.some((e) => e.update === FORM1 && e.state === 6)) break;
        }
        // as the first form's damage callback (0x080D4CC4: +0x16 |= 2 when its first life ends) and its state 3
        // (0x080D456A: state 0xE0) do it
        const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
        for (let i = 0; i < ROOM_SLOTS; i++) {
          if (buf.readUInt32LE(i * ENTITY) !== FORM1) continue;
          const at = ROOM_SLOT0 + i * ENTITY;
          await emu.write(at + 0x16, 16, buf.readUInt16LE(i * ENTITY + 0x16) | 2);
          await emu.write(at + 0x0c, 8, 0);
          await emu.write(at + 0x0b, 8, 0);
          await emu.write(at + 0x0a, 8, 0xe0);
          toP2.forced = toP2.reached = true;
        }
      }
      rec.toPhase2 = toP2;
      if (!toP2.reached) throw new Error('the fireball phase did not start');
      await shot('2-phase2');
      // ---------------------------------------------------------------- phase 2 (the fireball phase), then a hit
      // p2 frames of it (A every 120 frames), then the bot until a hit there starts the transformation (state 5)
      const toP3 = { frames: 0, reached: false, forced: false };
      for (let i = 0; i < p2 + 2400; i++) {
        const s = await step(i < p2 ? (i % 120 < 6 ? 'A' : 'none') : bot(i, emu.lastStatus.aos), i < p2 ? 'phase2' : 'toPhase3');
        const f1 = s.ents.find((e) => e.update === FORM1);
        if (f1) tx = f1.x;
        if (i < p2) trackStates(log1, s.ents, 100000 + i, [FORM1, CORE]);
        toP3.frames = i;
        if (!f1 || f1.state === 5) {
          toP3.reached = true;
          break;
        }
      }
      rec.phase12 = log1;
      rec.phase1Timers = Object.fromEntries(Object.entries(log1).filter(([k]) => k.endsWith(hex(FORM1))).map(([k, v]) => [k, segmentStats(v.filter(([t]) => t < p1))]));
      if (!toP3.reached) {
        // the first form's damage callback (0x080D4CDE): after its fireball phase (+0x16 bit 1 set), a hit -> state 5
        const buf = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
        for (let i = 0; i < ROOM_SLOTS; i++) {
          if (buf.readUInt32LE(i * ENTITY) !== FORM1) continue;
          const at = ROOM_SLOT0 + i * ENTITY;
          await emu.write(at + 0x0c, 8, 0);
          await emu.write(at + 0x0b, 8, 0);
          await emu.write(at + 0x0a, 8, 5);
          toP3.forced = toP3.reached = true;
        }
      }
      rec.toPhase3 = toP3;
      // ---------------------------------------------------------------- the transformation
      const tr = { frames: 0, finalAt: null, coreSub1At: null };
      const logT = {};
      for (let i = 0; i < 3000; i++) {
        const st = emu.lastStatus.aos;
        const s = await step(!inControl(st) ? (i % 12 < 2 ? 'A' : 'none') : 'none', 'transform');
        trackStates(logT, s.ents, i, [FORM1, CORE, ...FINAL_PARTS]);
        const core = s.ents.find((e) => e.update === CORE);
        if (core && core.sub === 1 && tr.coreSub1At === null) tr.coreSub1At = i;
        const body = s.ents.find((e) => e.update === BODY);
        tr.frames = i;
        // the final form fights once its body is in state 1 (its attack director appears for about 45 frames more)
        if (body && body.state === 1 && !s.ents.some((e) => e.update === FORM1)) {
          tr.finalAt = i;
          break;
        }
      }
      rec.transform = { ...tr, states: logT };
      if (tr.finalAt === null) throw new Error('the final form did not start');
      await shot('3-final');
      // ---------------------------------------------------------------- the final form (phase 3)
      const logF = {};
      let spedPartFrames = 0;
      for (let i = 0; i < final; i++) {
        const s = await step(i % 60 < 3 ? 'B' : 'none', 'final');
        trackStates(logF, s.ents, i, FINAL_PARTS);
        // the parts the gate lets change this frame: fighting (state 1..0xDF) and alive (HP > 0, hands HP-less)
        spedPartFrames += s.ents.filter((e) => FINAL_PARTS.includes(e.update) && e.state !== 0 && e.state < 0xe0 && (e.update === HANDS || e.hp > 0)).length;
        if ((i + 1) % 600 === 0) await shot(`4-final-${i + 1}`);
      }
      const dirKey = Object.keys(logF).find((k) => k.endsWith(hex(DIRECTOR)));
      rec.finalForm = { spedPartFrames, director: dirKey ? durations(logF[dirKey], TIMED) : null, handsChanges: Object.entries(logF).filter(([k]) => k.endsWith(hex(HANDS))).map(([, v]) => v.length) };
      // ---------------------------------------------------------------- the kill
      if (kill > 0) {
        await mailbox(emu, 'bossHp', { arg1: 1 });
        const ev = { flagFrame: null, blowAt: null, changedAfterBlow: 0, framesRun: 0 };
        let lastHp2 = 0;
        let bodyX = 120;
        for (let i = 0; i < kill; i++) {
          const st = emu.lastStatus.aos;
          let keys = 'none';
          if (st.menuState === 6) keys = i % 20 < 4 ? 'B' : 'none';
          else if (!inControl(st)) keys = i % 12 < 2 ? 'A' : 'none';
          else if (ev.flagFrame === null) {
            // jump attacks under the body (it fills the screen; its hit box is high up): within 6 px of it, a jump (A
            // on frames 0-9 of 40) and then the swing in the air (B on frames 12-14), never B while A is pressed: a jump
            // pressed during a swing is dropped, and with B every 6 frames a long weapon's swing (the ruleset's
            // [X]Balmung on seed 424242, 2026-10-24) ate nearly every jump while Soma stood 12 px away, at the old
            // dead zone, under a body he never reached
            const k = [];
            if (Math.abs(bodyX - st.player.x) > 6) k.push(bodyX < st.player.x ? 'LEFT' : 'RIGHT');
            if (i % 40 < 10) k.push('A');
            if (i % 40 >= 12 && i % 40 < 15) k.push('B');
            keys = k.join('+') || 'none';
          }
          const s = await frame(emu, keys);
          const d = await spdDelta();
          const b = s.ents.find((e) => e.update === BODY);
          if (b) bodyX = b.x;
          const core = s.ents.find((e) => e.update === CORE);
          const beaten = (core && core.state >= 0xe0) || s.ents.some((e) => FINAL_PARTS.includes(e.update) && e.state >= 0xe0);
          if (beaten && ev.blowAt === null) {
            ev.blowAt = i;
            await shot('5-blow');
          }
          if (ev.blowAt !== null) {
            const ch = d.extra + d.skip + d.bossExtra;
            ev.changedAfterBlow += ch;
            if (ch && (ev.detail ??= []).length < 12) {
              const lb = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24)).lastBoss;
              ev.detail.push({ frame: i, sinceBlow: i - ev.blowAt, d, lastBoss: hex(lb), ents: s.ents.filter((e) => e.update === CORE || FINAL_PARTS.includes(e.update)).map((e) => `${e.slot.toString(16)}:${hex(e.update).slice(6)}:s${e.state.toString(16)}.${e.sub}:hp${e.hp}`) });
            }
          }
          else count('killBeforeBlow', d);
          if (ev.flagFrame === null && b && b.hp > 1 && i - lastHp2 > 120 && inControl(s.a)) {
            await mailbox(emu, 'bossHp', { arg1: 1 });
            lastHp2 = i;
          }
          if (ev.flagFrame === null && parseInt(s.a.bossFlags, 16) & 1) {
            ev.flagFrame = i;
            await shot('6-defeat');
          }
          ev.framesRun = i;
          if (ev.flagFrame !== null && i - ev.flagFrame >= 300) break;
        }
        rec.kill = ev;
      }
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
    }
    report.runs.push(rec);
  }
  // verdicts: kg-final against kg-nospeed
  const base = report.runs.find((r) => r.rom === 'kg-nospeed');
  for (const r of report.runs) {
    const c = r.counters;
    const z = (p) => !c[p] || c[p].extra + c[p].skip + c[p].bossExtra === 0;
    const checks = { noEmulatorFailure: r.emulator?.result === 'ok' && !r.error, finalReached: r.transform?.finalAt != null };
    checks.normalBeforeFinal = ['intro', 'phase1', 'toPhase2', 'phase2', 'toPhase3', 'transform'].every(z);
    if (r.rom === 'kg-nospeed') checks.finalUnchanged = z('final');
    else {
      const fin = c.final ?? { bossExtra: 0, extra: 0 };
      r.finalRate = r.finalForm ? +(fin.bossExtra / r.finalForm.spedPartFrames).toFixed(4) : null;
      checks.finalRate = r.finalRate !== null && Math.abs(r.finalRate - 0.25) <= 0.005;
      checks.onlyBossParts = fin.extra === fin.bossExtra && (c.final?.skip ?? 0) === 0;
      const dv = base?.finalForm?.director;
      const dk = r.finalForm?.director;
      r.directorRatio = {};
      for (const k of TIMED) {
        const a = mean(dv?.[k] ?? []);
        const b = mean(dk?.[k] ?? []);
        r.directorRatio[k] = { nospeed: a, final: b, ratio: a && b ? +(a / b).toFixed(3) : null, expected: a ? +(a / 1.25).toFixed(2) : null };
      }
      checks.directorTimers = TIMED.every((k) => r.directorRatio[k].final !== null && Math.abs(r.directorRatio[k].final - r.directorRatio[k].expected) <= 1.5);
      // phase 1's timed states (every segment of a state.sub whose length never varies in kg-nospeed) last exactly as long
      const fixedSegs = (t) => Object.fromEntries(Object.entries(Object.values(t ?? {})[0] ?? {}).filter(([, v]) => v.length >= 2 && v.every((x) => x === v[0])).map(([k, v]) => [k, v[0]]));
      const want = fixedSegs(base?.phase1Timers);
      const got = Object.values(r.phase1Timers ?? {})[0] ?? {};
      r.phase1Compare = Object.fromEntries(Object.entries(want).map(([k, v]) => [k, { nospeed: v, final: got[k] ?? null }]));
      checks.phase1Timers = Object.keys(want).length > 0 && Object.entries(want).every(([k, v]) => (got[k] ?? []).length > 0 && got[k].every((x) => x === v));
      r.info = { phases12IdenticalToNospeed: !!base && JSON.stringify(base.phase12) === JSON.stringify(r.phase12) };
    }
    if (r.kill) {
      checks.defeated = r.kill.flagFrame != null;
      checks.unchangedAfterBlow = r.kill.changedAfterBlow === 0;
    }
    r.checks = checks;
    r.pass = Object.values(checks).every(Boolean);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ sdk
export async function runSdk(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runSdk', args: opts }, () => runSdkLive(opts));
}

async function runSdkLive({ roms, out, frames = 1200 }) {
  const report = { part: 'sdk', frames, runs: [] };
  const music = {};
  for (const n of ['sdk-qol', 'sdk-probe', 'sdk-rotate', 'sdk-all']) {
    const file = path.join(roms, `${n}.gba`);
    if (!fs.existsSync(file)) continue;
    const emu = await AosEmu.start({ rom: file, outDir: out });
    const rec = { rom: n, crc32: emu.ready.crc32, musicChanges: [], screenshots: [] };
    try {
      await emu.write(PROBE_COUNTER, 32, 0);
      let last = null;
      const sample = async (label) => {
        const id = await emu.read(MUSIC_ID, 16);
        const up = await emu.read(0x02000000, 32);
        if (id !== last) rec.musicChanges.push({ at: label, id: hex(id, 4), uptime: up });
        last = id;
      };
      // boot and title, sampled every 30 frames
      for (let i = 0; i < 60; i++) {
        must(await emu.run(30), 'boot');
        await sample(`boot+${(i + 1) * 30}`);
      }
      await emu.screenshot(`${n}-title.png`);
      rec.screenshots.push(emu.out(`${n}-title.png`));
      const ng = await newGameToControl(emu, { reuse: true });
      await sample('control');
      for (let i = 0; i < frames / 30; i++) {
        await emu.keys(i % 8 < 4 ? 'RIGHT' : i % 8 === 5 ? 'B' : 'LEFT');
        must(await emu.run(30), 'walk');
        await sample(`walk+${(i + 1) * 30}`);
      }
      await emu.keys('none');
      await emu.screenshot(`${n}-ingame.png`);
      rec.screenshots.push(emu.out(`${n}-ingame.png`));
      rec.controlFrame = ng.controlFrame;
      rec.probeCalls = await emu.read(PROBE_COUNTER, 32);
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
    }
    music[n] = rec.musicChanges.map((m) => m.id);
    report.runs.push(rec);
  }
  for (const rec of report.runs) {
    const ids = rec.musicChanges.map((m) => m.id).filter((id) => id !== '0x0000' && id !== '0xFFFF');
    const c = { noEmulatorFailure: rec.emulator?.result === 'ok' && !rec.error, music: ids.length > 0 };
    if (rec.rom === 'sdk-probe') {
      c.probeCounted = rec.probeCalls > 0;
      c.sameMusicAsQol = JSON.stringify(music['sdk-probe']) === JSON.stringify(music['sdk-qol']);
    }
    if (rec.rom === 'sdk-rotate' || rec.rom === 'sdk-all') {
      // change by change against the QoL-only ROM: a song the SDK lists as music (music_ids) is replaced by the
      // rotation of the uptime when it was played (stored a frame or two after the call: the uptime may have crossed
      // a 4096-frame boundary in between, so the previous index counts too); anything else plays unchanged
      const base = report.runs.find((r) => r.rom === 'sdk-qol')?.musicChanges ?? [];
      c.sameSongCount = base.length === rec.musicChanges.length;
      c.rotated = c.sameSongCount && rec.musicChanges.every((m, i) => {
        const b = parseInt(base[i].id, 16);
        const id = parseInt(m.id, 16);
        if (!SDK_MUSIC_IDS.includes(b)) return id === b;
        const k = Math.floor(m.uptime / 4096);
        return [k, k - 1].some((j) => SDK_MUSIC_IDS[((j % 32) + 32) % 32] === id);
      });
      c.someSongRotated = rec.musicChanges.some((m, i) => base[i] && m.id !== base[i].id);
    }
    rec.checks = c;
    rec.pass = Object.values(c).every(Boolean);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const part = argv[0] ?? 'all';
  const roms = opt('--roms');
  const out = safeOutDir(opt('--out', path.join(roms, 'out')));
  const names = opt('--names', null)?.split(',');
  (async () => {
    const reports = {};
    if (part === 'graham' || part === 'all') reports.graham = await runGraham({ roms, out, ...(names ? { names } : {}), p1: Number(opt('--p1', 1500)), p2: Number(opt('--p2', 1800)), kill: Number(opt('--kill', 4000)) });
    if (part === 'final' || part === 'all') reports.final = await runFinal({ roms, out, ...(names ? { names } : {}), p1: Number(opt('--p1', 900)), p2: Number(opt('--p2', 600)), final: Number(opt('--final', 1800)), kill: Number(opt('--kill', 3000)) });
    if (part === 'sdk' || part === 'all') reports.sdk = await runSdk({ roms, out });
    const text = JSON.stringify(reports, null, 1);
    if (opt('--json')) fs.writeFileSync(opt('--json'), text);
    console.log(text);
    process.exitCode = Object.values(reports).every((r) => r.pass) ? 0 : 1;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
