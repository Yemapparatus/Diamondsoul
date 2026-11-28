#!/usr/bin/env node
// tools/verify/dbt2/mech.mjs - verifier: is phase 2 of "Double Balore (both at once)" a TRUE double, and is it stable?
// Independent of the module's own counters: the call-site counters of lib.mjs (scratch ROMs from roms.mjs), a census of
// every room / particle slot every 2 frames, OAM, Soma's HP. Plans (from a savestate taken when the bodies idle):
//   rate     per band (hi 1200-1999 HP: a beam every 128 frames; lo 300-999: every 80) and stagger (step / half): HP
//            pinned, --frames frames with the chase-and-hit bot; per body: beam / flame / flare / ember / affine attempts,
//            failures, particle-slot placements; per 3600 game frames; flame lifecycles (premature removal), beams at
//            once, hidden-while-armed flames, flames missing from OAM, OBJ cycle budget per scanline, attack palettes
//   damage   god mode OFF, Soma HP 9999, both pinned in the lo band, Soma standing still: HP lost per hit, hits per
//            3600 game frames, which flames (room / particle slot) were near Soma at each hit; hitbox flags and the
//            hitbox table entries of room vs particle flames
//   deaths   origFirst, copyFirst, mixed (one in phase 2, the other punching), each with a pause opened mid-fade of the
//            first death; failed spawns, premature flame removals, stuck entities after each death, rewards, palettes
//   stress   --frames (default 12000) of seeded random input (START / SELECT / L / R included) alternating with the bot,
//            HP pushed through both phases, both killed at random-ish moments; the runner's watchdog (crash / hang /
//            reset), failed spawns, premature removals, stuck entities
//   node tools/verify/dbt2/mech.mjs --rom <x.gba> --out <dir> [--plans rate,damage,deaths,stress] [--frames 3600]
//        [--seeds 1,2] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { enterBossRoom, gymTo, must, parseArgs, readMeta, safeOutDir, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, NROOM, PART0, U, census, countersOn, dbtState, hex, oamScan, quantiles, readCounters } from './lib.mjs';

const BANDS = { hi: { pin: [1200, 1999], cycle: 128 }, lo: { pin: [300, 999], cycle: 80 } };
const PAL = 0x0820b92c;
const COPY_UID = 0x3c;
const BALORE_ROLES = new Set(['body', 'pupil', 'half', 'part3', 'hand', 'arm', 'flare', 'beam', 'flame']);

function rng32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bodiesIn = (cen) => {
  const bs = cen.filter((e) => e.role === 'body');
  return { bs, orig: bs.find((b) => b.uid !== COPY_UID) ?? null, copy: bs.find((b) => b.uid === COPY_UID) ?? null };
};

async function approach(emu, dir, maxFrames = 900) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0;
  let spent = 0;
  while (spent < maxFrames && (await forced())) {
    must(await emu.run(10), 'door walk-in');
    spent += 10;
  }
  while (spent < maxFrames) {
    await emu.keys(dir);
    must(await emu.run(10), 'approach');
    spent += 10;
    if (await forced()) break;
  }
  await emu.keys('none');
  return spent;
}

/** New game -> gym -> Balore -> the bodies idle (state 2). Saves <name>-pre (cutscene running) and <name>-s0. */
async function setup(emu, rom, ctx) {
  const meta = readMeta(rom);
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
  const dir = await enterBossRoom(emu, a.target);
  await approach(emu, dir);
  await emu.saveState(ctx.pre);
  const r = await toIdle(emu, ctx);
  await emu.saveState(ctx.s0);
  return r;
}

async function toIdle(emu, ctx, { pauseAt = null } = {}) {
  let first = null;
  let paused = null;
  for (let f = 0; f < 8000; f += 2) {
    const cen = await census(emu);
    const { bs } = bodiesIn(cen);
    if (bs.length && first === null) first = f;
    if (first !== null && pauseAt !== null && paused === null && f - first >= pauseAt) {
      paused = await pauseFor(emu, 90);
    }
    if (first !== null && f - first > 30 && bs.length === ctx.expectBodies && bs.every((b) => b.state === 2)) {
      await toughen(emu);
      must(await emu.run(30), 'settle');
      return { firstBodyAt: first, idleAt: f, bodies: bs.map((b) => ({ uid: b.uid, hp: b.hp, x: b.x, slot: hex(b.slot, 2) })), paused };
    }
    if (first === null) {
      const st = emu.lastStatus?.aos;
      if (st && st.menuState === 6) await emu.press('B', 4, 20);
    }
    must(await emu.run(2), 'entry');
  }
  throw new Error('bodies never idle');
}

/** Opens the pause menu, keeps it `frames` frames, closes it; returns what happened. */
async function pauseFor(emu, frames) {
  const r0 = (await emu.status()).aos;
  must(await emu.press('START', 2, 4), 'pause');
  let opened = false;
  for (let i = 0; i < 30 && !opened; i++) {
    must(await emu.run(2), 'pause open');
    opened = (await emu.read(0x02000064, 8)) === 6;
  }
  must(await emu.run(frames), 'paused');
  let closed = false;
  for (let i = 0; i < 4 && !closed; i++) {
    // START closes the menu (it takes a few frames); B backs out of a sub-menu the random input may have opened
    must(await emu.press(i === 0 ? 'START' : 'B', 2, 10), 'unpause');
    for (let k = 0; k < 30 && !closed; k++) {
      closed = (await emu.read(0x02000064, 8)) === 1;
      if (!closed) must(await emu.run(2), 'closing');
    }
  }
  must(await emu.run(6), 'after unpause');
  return { opened, closed, menuBefore: r0.menuState };
}

// ------------------------------------------------------------------------------------------------ palette checks
async function paletteState(emu) {
  return { ptr: await emu.readBytes(GAME.palPtr, 16), row: await emu.readBytes(GAME.palRow, 4), buf: await emu.readBytes(GAME.objPal + 0x0a * 32, 4 * 32) };
}
/** Steady bodies (row 0), drawn fists (row 8) and every phase-2 attack (row 16): entry, row and colours. */
function paletteProblems(cen, ps, romBuf) {
  const bad = [];
  for (const e of cen) {
    let want = null;
    let spr = null;
    if (e.role === 'body' && (e.state === 2 || e.state === 3) && !(e.f58 & 0x20)) want = 0;
    else if (e.role === 'hand' && e.state >= 2 && e.state <= 7 && !(e.f58 & 0x20)) want = 8;
    else if ((e.role === 'flare' || e.role === 'beam' || e.role === 'flame') && e.state !== 0 && !(e.f58 & 0x20)) {
      spr = (e.f5a >> 3) & 15;
      if (spr === 4) continue; // hit flash
      want = 16;
    }
    if (want === null) continue;
    const ent = spr !== null ? spr : e.pal2c;
    const i = ent - 0x0a;
    const who = `${e.role}@${hex(e.slot, 2)} s${e.state}`;
    if (i < 0 || i > 3) {
      bad.push(`${who}: palette ${ent}`);
      continue;
    }
    if (ps.ptr.readUInt32LE(i * 4) !== PAL) bad.push(`${who}: entry ${hex(ent, 2)} holds ${hex(ps.ptr.readUInt32LE(i * 4))}`);
    else if (ps.row[i] !== want) bad.push(`${who}: entry ${hex(ent, 2)} row ${ps.row[i]} want ${want}`);
    else {
      const o = PAL - 0x08000000 + 4 + want * 32;
      if (!ps.buf.subarray(i * 32, i * 32 + 32).equals(romBuf.subarray(o, o + 32))) bad.push(`${who}: entry ${hex(ent, 2)} colours != row ${want}`);
    }
  }
  return bad;
}

// ------------------------------------------------------------------------------------------------ the measuring loop
function newTrack() {
  return {
    flames: new Map(),
    beams: new Map(),
    ended: { flames: 0, premature: [], lifetimes: { room: [], part: [] }, armedFrames: { room: [], part: [] } },
    beamsSeen: new Map(), // body -> count
    beamsEnded: [],
    flaresSeen: new Map(),
    flareAddrs: new Set(),
    f72: { room: {}, part: {} },
    hiddenArmed: 0,
    flameSamples: { room: 0, part: 0 },
    bothSweeping: 0,
    maxSweeping: 0,
    peaks: { room: 0, part: 0, flames: 0 },
    oam: { samples: 0, flamesChecked: 0, notInOam: 0, cycleDropped: 0, maxCount: 0, maxLine: 0, overBudgetLines: 0, examples: [] },
    pal: { samples: 0, bad: 0, examples: [] },
  };
}

function finalizeFlame(T, r, n, why) {
  T.ended.flames++;
  const range = r.slot > 0x48 ? 'part' : 'room';
  if (r.lastState <= 2) T.ended.premature.push({ n, slot: hex(r.slot, 2), lastState: r.lastState, lastTimer: r.lastTimer, age: n - r.born, why });
  else {
    T.ended.lifetimes[range].push(n - r.born);
    T.ended.armedFrames[range].push(r.armed * 2);
  }
}

function trackSample(T, cen, n) {
  const seenF = new Set();
  let sweeping = 0;
  const sweepBodies = new Set();
  let room = 0;
  let part = 0;
  let flames = 0;
  for (const e of cen) {
    if (e.slot <= 0x48) room++;
    else part++;
    if (e.role === 'flame') {
      flames++;
      seenF.add(e.addr);
      let r = T.flames.get(e.addr);
      if (r && (e.state < r.lastState || (e.state === r.lastState && e.state === 3 && e.timer > r.lastTimer))) {
        finalizeFlame(T, r, n, 'slot reused');
        r = null;
      }
      if (!r) {
        r = { slot: e.slot, born: n, body: e.w18, lastState: e.state, lastTimer: e.timer, armed: 0 };
        T.flames.set(e.addr, r);
      }
      r.lastState = e.state;
      r.lastTimer = e.timer;
      if (e.state === 2) {
        const range = e.slot > 0x48 ? 'part' : 'room';
        T.flameSamples[range]++;
        T.f72[range][hex(e.f72, 2)] = (T.f72[range][hex(e.f72, 2)] ?? 0) + 1;
        if (e.f72 & 1) r.armed++;
        if (e.f58 & 0x20) T.hiddenArmed++;
      }
    } else if (e.role === 'beam') {
      let r = T.beams.get(e.addr);
      if (r && e.state < r.lastState) {
        T.beamsEnded.push({ body: r.body, len: n - r.born });
        T.beams.delete(e.addr);
        r = null;
      }
      if (!r) {
        r = { body: e.w18, born: n, lastState: e.state };
        T.beams.set(e.addr, r);
        T.beamsSeen.set(e.w18, (T.beamsSeen.get(e.w18) ?? 0) + 1);
      }
      r.lastState = e.state;
      if (e.state === 1 || e.state === 2) {
        sweeping++;
        sweepBodies.add(e.w18);
      }
    } else if (e.role === 'flare') {
      if (!T.flareAddrs.has(e.addr)) {
        T.flareAddrs.add(e.addr);
        T.flaresSeen.set(e.w18, (T.flaresSeen.get(e.w18) ?? 0) + 1);
      }
    }
  }
  for (const [a, r] of T.flames) {
    if (!seenF.has(a)) {
      finalizeFlame(T, r, n, 'gone');
      T.flames.delete(a);
    }
  }
  const beamAddrs = new Set(cen.filter((e) => e.role === 'beam').map((e) => e.addr));
  for (const [a, r] of T.beams) {
    if (!beamAddrs.has(a)) {
      T.beamsEnded.push({ body: r.body, len: n - r.born });
      T.beams.delete(a);
    }
  }
  const flareNow = new Set(cen.filter((e) => e.role === 'flare').map((e) => e.addr));
  for (const a of [...T.flareAddrs]) if (!flareNow.has(a)) T.flareAddrs.delete(a);
  T.maxSweeping = Math.max(T.maxSweeping, sweeping);
  if (sweepBodies.size >= 2) T.bothSweeping++;
  T.peaks.room = Math.max(T.peaks.room, room);
  T.peaks.part = Math.max(T.peaks.part, part);
  T.peaks.flames = Math.max(T.peaks.flames, flames);
}

async function oamSample(emu, T, cen) {
  const oam = await emu.readBytes(0x07000000, 1024);
  const disp = await emu.read(GAME.dispcnt, 16);
  const s = oamScan(oam, disp);
  T.oam.samples++;
  T.oam.maxCount = Math.max(T.oam.maxCount, s.used);
  T.oam.maxLine = Math.max(T.oam.maxLine, s.maxLine);
  if (s.maxLine > s.budget) T.oam.overBudgetLines++;
  // dropped scanlines (past the OBJ cycle budget) of on-screen sprites by kind: attacks (palette 13: flames, beam
  // segments, flares), faces (10), fists (11 / 12), Soma (0), embers (6 / 7)
  const kind = (o) => (o.pal === 13 ? (o.affine ? 'attackAffine' : 'attack') : o.pal === 10 ? 'face' : o.pal === 11 || o.pal === 12 ? 'fist' : o.pal === 0 ? 'soma' : o.pal === 6 || o.pal === 7 ? 'ember' : 'other');
  T.oam.dropLines ??= {};
  T.oam.lines ??= {};
  for (const o of s.ents) {
    if (!o.lines) continue;
    const k = kind(o);
    T.oam.lines[k] = (T.oam.lines[k] ?? 0) + o.lines;
    if (o.droppedLines) T.oam.dropLines[k] = (T.oam.dropLines[k] ?? 0) + o.droppedLines;
  }
  T.oam.flameAnyDrop ??= 0;
  T.oam.flameHalfDrop ??= 0;
  for (const e of cen) {
    if (e.role !== 'flame' || e.state !== 2) continue;
    if (e.x < 8 || e.x > 232 || e.y < 8 || e.y > 168) continue;
    T.oam.flamesChecked++;
    const pal = (e.f5a >> 3) & 15;
    const m = s.ents.filter((o) => o.pal === pal && !o.affine && o.x <= e.x + 12 && o.x + o.w >= e.x - 12 && o.y <= e.y + 12 && o.y + o.h >= e.y - 48);
    if (!m.length) {
      T.oam.notInOam++;
      if (T.oam.examples.length < 6) T.oam.examples.push({ slot: hex(e.slot, 2), x: e.x, y: e.y, pal, f58: hex(e.f58, 2), oamCount: s.used });
      continue;
    }
    const best = m.sort((a, b) => Math.abs(a.x + a.w / 2 - e.x) - Math.abs(b.x + b.w / 2 - e.x))[0];
    if (best.droppedLines) T.oam.flameAnyDrop++;
    if (best.lines && best.droppedLines * 2 >= best.lines) T.oam.flameHalfDrop++;
    if (best.lines && best.droppedLines >= best.lines) T.oam.cycleDropped++;
  }
}

function summarize(T) {
  const per = {};
  for (const [b, c] of T.beamsSeen) per[hex(b)] = { beams: c };
  for (const [b, c] of T.flaresSeen) (per[hex(b)] ??= {}).flares = c;
  return {
    flamesEnded: T.ended.flames,
    premature: T.ended.premature.length,
    prematureExamples: T.ended.premature.slice(0, 6),
    lifetime: { room: quantiles(T.ended.lifetimes.room), part: quantiles(T.ended.lifetimes.part) },
    armedFrames: { room: quantiles(T.ended.armedFrames.room), part: quantiles(T.ended.armedFrames.part) },
    f72: T.f72,
    flameSamples: T.flameSamples,
    hiddenArmed: T.hiddenArmed,
    census: per,
    beamLen: quantiles(T.beamsEnded.map((x) => x.len)),
    maxSweeping: T.maxSweeping,
    bothSweepingSamples: T.bothSweeping,
    peaks: T.peaks,
    oam: T.oam,
    pal: T.pal,
  };
}

/**
 * Runs `frames` frames (2 per step): census + tracking every step, HP pinning (`hp(body) -> [floor, max] | null`), keys
 * by `mode` ('bot' | 'still' | 'random' | function), Soma's HP losses (damage), OAM every 6, palettes every 30.
 */
async function measure(emu, ctx, { frames, mode = 'bot', hp = null, rnd = null, track = null, damage = false, stopWhen = null, label = '' }) {
  const T = track ?? newTrack();
  const gf0 = await emu.read(GAME.frame, 32);
  let n = 0;
  let lastTough = 0;
  let lastHp = null;
  const hits = [];
  let held = 'none';
  let holdLeft = 0;
  while (n < frames) {
    const cen = await census(emu);
    trackSample(T, cen, n);
    const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
    if (damage) {
      if (lastHp !== null && st.hp < lastHp) {
        const px = st.player.x;
        const near = cen.filter((e) => e.role === 'flame' && e.state === 2 && Math.abs(e.x - px) <= 40).map((e) => ({ slot: hex(e.slot, 2), part: e.slot > 0x48, dx: e.x - px, f72: hex(e.f72, 2) }));
        const nearBody = cen.filter((e) => ['body', 'hand', 'arm'].includes(e.role) && Math.abs(e.x - px) <= 48 && Math.abs(e.y - st.player.y) <= 64).map((e) => e.role);
        hits.push({ n, dmg: lastHp - st.hp, near, nearBody });
      }
      if (st.hp < 3000) {
        await emu.write(GAME.playerHp, 16, 9999);
        lastHp = 9999;
      } else lastHp = st.hp;
    } else if (n - lastTough >= 60) {
      await toughen(emu);
      lastTough = n;
    }
    const { bs } = bodiesIn(cen);
    if (hp) {
      for (const b of bs) {
        if (b.state === 4) continue;
        const lim = hp(b);
        if (!lim) continue;
        const [floor, max] = lim;
        if (b.hp > 0 && b.hp < floor) await emu.write(b.addr + 0x34, 16, Math.min(max ?? 9999, floor + 200));
        else if (max != null && b.hp > max) await emu.write(b.addr + 0x34, 16, max);
      }
    }
    if (n % 6 === 0) await oamSample(emu, T, cen);
    if (n % 30 === 0) {
      // not while a menu dims the screen, nor during a death's white flash (substates 0-2 flash every palette)
      const flash = cen.some((e) => e.role === 'body' && e.state === 4 && e.sub <= 2);
      if (st.menuState !== 1 || flash) T.pal.skipped = (T.pal.skipped ?? 0) + 1;
      else {
        const ps = await paletteState(emu);
        const bad = paletteProblems(cen, ps, ctx.romBuf);
        T.pal.samples++;
        if (bad.length) {
          T.pal.bad++;
          if (T.pal.examples.length < 6) T.pal.examples.push({ label, n, bad: bad.slice(0, 3), rows: [...ps.row] });
        }
      }
    }
    if (stopWhen && (await stopWhen(cen, st, n))) break;
    let keys = 'none';
    const m = typeof mode === 'function' ? mode(cen, st, n) : mode;
    if (m === 'bot') keys = botKeys(cen, st, n);
    else if (m === 'random') {
      if (holdLeft <= 0) {
        held = randomKeys(rnd);
        holdLeft = 2 + Math.floor(rnd() * 20);
      }
      holdLeft -= 2;
      keys = held;
    } else if (typeof m === 'string' && m !== 'still') keys = m;
    await emu.keys(keys);
    const r = must(await emu.run(2), `measure ${label}`);
    n += r.ran ?? 2;
  }
  await emu.keys('none');
  const gameFrames = ((await emu.read(GAME.frame, 32)) - gf0) >>> 0;
  return { T, frames: n, gameFrames, hits };
}

function botKeys(cen, st, n) {
  if (st.menuState === 6) return n % 20 < 4 ? 'B' : 'none';
  if (!inControl(st)) return n % 12 < 2 ? 'A' : 'none';
  const bs = cen.filter((e) => e.role === 'body' && e.state !== 4);
  const px = st.player.x;
  const t = bs.sort((a, b) => Math.abs(a.x - px) - Math.abs(b.x - px))[0];
  if (!t) return 'none';
  const dx = t.x - px;
  const k = [];
  if (Math.abs(dx) > 28) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
  else if (n % 28 < 2) k.push(dx >= 0 ? 'RIGHT' : 'LEFT');
  if (Math.abs(dx) <= 56 && n % 14 < 3) k.push('B');
  if (t.y < st.player.y - 40 && n % 64 >= 40 && n % 64 < 52) k.push('A');
  return k.length ? k.join('+') : 'none';
}

function randomKeys(rnd) {
  const pool = ['LEFT', 'RIGHT', 'UP', 'DOWN', 'A', 'B', 'R', 'L'];
  const k = [];
  for (const p of pool) if (rnd() < 0.22) k.push(p);
  if (rnd() < 0.03) k.push('START');
  if (rnd() < 0.02) k.push('SELECT');
  return k.length ? k.join('+') : 'none';
}

// ------------------------------------------------------------------------------------------------ plans
async function alignToBand(emu, ctx, band, stagger) {
  const B = BANDS[band];
  let cen = await census(emu);
  for (const b of bodiesIn(cen).bs) await emu.write(b.addr + 0x34, 16, B.pin[1]);
  for (let w = 0; w < 1800; w += 2) {
    cen = await census(emu);
    const { bs, orig, copy } = bodiesIn(cen);
    for (const b of bs) if (b.hp < B.pin[0] || b.hp > B.pin[1]) await emu.write(b.addr + 0x34, 16, B.pin[1]);
    if (bs.length && bs.every((b) => b.state === 3 && b.sub === 1 && b.timer > 4)) {
      let aligned = null;
      if (orig && copy) {
        const want = Math.min(255, orig.timer + (stagger === 'half' ? B.cycle >> 1 : 0));
        await emu.write(copy.addr + 0x0d, 8, want);
        aligned = { orig: orig.timer, copy: want };
      }
      return { waited: w, aligned };
    }
    must(await emu.run(2), 'into phase 2');
  }
  throw new Error(`${band}: bodies never reached phase 2 substate 1`);
}

function perBody(cnt, cen0, gameFrames) {
  const { orig, copy } = bodiesIn(cen0);
  const out = {};
  const scale = (v) => (gameFrames ? Math.round((v * 36000) / gameFrames) / 10 : null);
  for (const r of cnt.recs) {
    const who = orig && r.body === orig.addr ? 'orig' : copy && r.body === copy.addr ? 'copy' : hex(r.body);
    out[who] = {
      beams: r.beam, flames: r.flame, flares: { att: r.flareA.att + r.flareB.att, fail: r.flareA.fail + r.flareB.fail, part: r.flareA.part + r.flareB.part },
      embers: { att: r.emberBurn.att + r.emberDie.att, fail: r.emberBurn.fail + r.emberDie.fail }, affine: { flare: r.flareAffine, beam: r.beamAffine },
      per3600: { beams: scale(r.beam.att - r.beam.fail), flames: scale(r.flame.att - r.flame.fail), beamTries: scale(r.beam.att), flameTries: scale(r.flame.att) },
      flamesPerBeam: r.beam.att - r.beam.fail ? Math.round(((r.flame.att - r.flame.fail) / (r.beam.att - r.beam.fail)) * 100) / 100 : null,
    };
  }
  return out;
}

async function planRate(emu, ctx, rep) {
  const runs = ctx.expectBodies === 2 ? [['hi', 'step'], ['hi', 'half'], ['lo', 'step'], ['lo', 'half']] : [['hi', 'step'], ['lo', 'step']];
  rep.rate = [];
  for (const [band, stagger] of runs) {
    await emu.loadState(ctx.s0);
    await emu.clearFail();
    await toughen(emu);
    const al = await alignToBand(emu, ctx, band, stagger);
    const cen0 = await census(emu);
    await countersOn(emu);
    const m = await measure(emu, ctx, { frames: ctx.frames, mode: 'bot', hp: () => BANDS[band].pin, label: `rate-${band}-${stagger}` });
    const cnt = await readCounters(emu);
    await emu.screenshot(path.join(ctx.outDir, `${ctx.name}-rate-${band}-${stagger}.png`));
    rep.rate.push({ band, stagger, ...al, frames: m.frames, gameFrames: m.gameFrames, lag: m.frames - m.gameFrames, counters: { calls: cnt.calls, unknown: cnt.unknown, overflow: cnt.overflow }, perBody: perBody(cnt, cen0, m.gameFrames), track: summarize(m.T), dbt: ctx.expectBodies === 2 ? await dbtState(emu) : null });
    console.error(`[${ctx.name}] rate ${band}-${stagger}: ${JSON.stringify(rep.rate.at(-1).perBody)}`);
  }
}

async function hitboxTable(emu, cen) {
  const out = { room: new Set(), part: new Set() };
  for (const e of cen) {
    if (e.role !== 'flame' || e.state !== 2) continue;
    const hb = await emu.readBytes(0x03001a58 + e.hbi * 8, 8);
    // relative to the flame's screen position: the table is screen-space (left, top, right, bottom as s16?)
    const rel = [hb.readInt16LE(0) - e.x, hb.readInt16LE(2) - e.y, hb.readInt16LE(4) - e.x, hb.readInt16LE(6) - e.y].join(',');
    out[e.slot > 0x48 ? 'part' : 'room'].add(`${rel} hbi=${e.hbi === e.slot ? 'slot' : hex(e.hbi, 2)}`);
  }
  return { room: [...out.room].slice(0, 8), part: [...out.part].slice(0, 8) };
}

async function planDamage(emu, ctx, rep) {
  await emu.loadState(ctx.s0);
  await emu.clearFail();
  await emu.write(GAME.gymGod, 8, 0);
  await emu.write(GAME.playerMaxHp, 16, 9999);
  await emu.write(GAME.playerHp, 16, 9999);
  const al = await alignToBand(emu, ctx, 'lo', 'step');
  // Soma walks to the middle of the screen (both faces' flame paths cross it), then stands still
  for (let i = 0; i < 60; i++) {
    const st = (await emu.status()).aos;
    if (Math.abs(st.player.x - 120) <= 6) break;
    await emu.keys(st.player.x < 120 ? 'RIGHT' : 'LEFT');
    must(await emu.run(2), 'to the middle');
  }
  await emu.keys('none');
  await emu.write(GAME.gymGod, 8, 0);
  await countersOn(emu);
  const cen0 = await census(emu);
  let hb = null;
  const m = await measure(emu, ctx, {
    frames: ctx.frames,
    mode: 'still',
    damage: true,
    hp: () => BANDS.lo.pin,
    label: 'damage',
    stopWhen: async (cen, st, n) => {
      if (!hb && n > 600 && cen.some((e) => e.role === 'flame' && e.state === 2 && e.slot > 0x48) && cen.some((e) => e.role === 'flame' && e.state === 2 && e.slot <= 0x48)) hb = await hitboxTable(emu, cen);
      return false;
    },
  });
  const cnt = await readCounters(emu);
  const god = await emu.read(GAME.gymGod, 8);
  const h = m.hits;
  const byRange = { onlyParticleFlamesNear: h.filter((x) => x.near.length && x.near.every((f) => f.part)).length, onlyRoomFlamesNear: h.filter((x) => x.near.length && x.near.every((f) => !f.part)).length, mixed: h.filter((x) => x.near.some((f) => f.part) && x.near.some((f) => !f.part)).length, noFlameNear: h.filter((x) => !x.near.length).length };
  rep.damage = {
    aligned: al, godAfter: god, frames: m.frames, gameFrames: m.gameFrames, hits: h.length, per3600: m.gameFrames ? Math.round((h.length * 36000) / m.gameFrames) / 10 : null,
    dmg: quantiles(h.map((x) => x.dmg)), byRange, examples: h.slice(0, 5), noFlameExamples: h.filter((x) => !x.near.length).slice(0, 4),
    perBody: perBody(cnt, cen0, m.gameFrames), track: summarize(m.T), hitbox: hb,
  };
  console.error(`[${ctx.name}] damage: ${h.length} hits, ${JSON.stringify(byRange)}`);
}

/** Kills `addr` (HP 1 while the bot hits it; the others held >= floor). Returns frames, or null when not killed. */
async function kill(emu, ctx, T, addr, otherFloor, { label, pauseMidFade = false }) {
  let killedAt = null;
  let pause = null;
  const m = await measure(emu, ctx, {
    frames: 4000,
    track: T,
    label,
    mode: (cen, st, n) => {
      const b = cen.find((e) => e.addr === addr && e.role === 'body');
      if (b && b.state !== 4) return botKeysOn(b, st, n);
      return 'none';
    },
    hp: (b) => (b.addr === addr ? [0, 1] : otherFloor),
    stopWhen: async (cen, st, n) => {
      const b = cen.find((e) => e.addr === addr);
      if (!b || b.role !== 'body') return true;
      if (b.state === 4 && killedAt === null) killedAt = n;
      if (b.state === 4 && pauseMidFade && !pause && b.sub >= 3) {
        const before = await paletteState(emu);
        pause = { atSub: b.sub, rowsBefore: [...before.row], ...(await pauseFor(emu, 90)) };
        const after = await paletteState(emu);
        const cen2 = await census(emu);
        pause.rowsAfter = [...after.row];
        pause.problemsAfter = paletteProblems(cen2.filter((e) => e.w18 !== addr && e.addr !== addr), after, ctx.romBuf).slice(0, 4);
      }
      return false;
    },
  });
  return { killedAt, frames: m.frames, pause };
}
function botKeysOn(t, st, n) {
  if (st.menuState === 6) return n % 20 < 4 ? 'B' : 'none';
  if (!inControl(st)) return n % 12 < 2 ? 'A' : 'none';
  const dx = t.x - st.player.x;
  const k = [];
  if (Math.abs(dx) > 28) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
  else if (n % 28 < 2) k.push(dx >= 0 ? 'RIGHT' : 'LEFT');
  if (Math.abs(dx) <= 56 && n % 14 < 3) k.push('B');
  if (t.y < st.player.y - 40 && n % 64 >= 40 && n % 64 < 52) k.push('A');
  return k.length ? k.join('+') : 'none';
}

async function scanRewards(emu, seen) {
  const buf = await emu.readBytes(PART0, 135 * 0x84);
  for (let i = 0; i < 135; i++) {
    const u = buf.readUInt32LE(i * 0x84);
    if (u === U.orb) seen.orb.add(i);
    if (u === U.soul) seen.soul.add(i);
  }
}

const stray = (cen, liveBodies) => cen.filter((e) => BALORE_ROLES.has(e.role) && e.role !== 'flame' && e.role !== 'body' && !liveBodies.has(e.w18)).map((e) => `${e.role}@${hex(e.slot, 2)} s${e.state} owner ${hex(e.w18)}`);

async function planDeaths(emu, ctx, rep) {
  rep.deaths = {};
  for (const order of ['origFirst', 'copyFirst', 'mixed']) {
    await emu.loadState(ctx.s0);
    await emu.clearFail();
    await toughen(emu);
    const T = newTrack();
    const r = (rep.deaths[order] = { order });
    let cen = await census(emu);
    let { orig, copy } = bodiesIn(cen);
    if (!orig || !copy) throw new Error('deaths: two bodies needed');
    const first = order === 'copyFirst' ? copy : orig;
    const second = first === orig ? copy : orig;
    await countersOn(emu);
    const g0 = { bossFlags: await emu.read(GAME.bossFlags, 16) };
    // phase 2 for both (mixed: the second stays in phase 1, punching)
    await emu.write(first.addr + 0x34, 16, 1900);
    if (order !== 'mixed') await emu.write(second.addr + 0x34, 16, 1900);
    r.before = await measure(emu, ctx, { frames: 900, track: T, hp: (b) => (order === 'mixed' && b.addr === second.addr ? [2100, null] : [300, 1999]), label: `${order}-before` }).then((m) => ({ frames: m.frames, gameFrames: m.gameFrames }));
    cen = await census(emu);
    r.statesBefore = bodiesIn(cen).bs.map((b) => `${b.uid === COPY_UID ? 'copy' : 'orig'}:${b.state}`);
    // the first death, with the pause menu opened in the middle of his fade
    r.firstKill = await kill(emu, ctx, T, first.addr, order === 'mixed' ? [2100, null] : [300, 1999], { label: `${order}-kill1`, pauseMidFade: true });
    const seen = { orb: new Set(), soul: new Set() };
    await scanRewards(emu, seen);
    cen = await census(emu);
    r.afterFirst = { bossFlags: await emu.read(GAME.bossFlags, 16), orbs: seen.orb.size, souls: seen.soul.size, stray: stray(cen, new Set(bodiesIn(cen).bs.map((b) => b.addr))), dbt: await dbtState(emu), survivor: bodiesIn(cen).bs.map((b) => `${b.uid === COPY_UID ? 'copy' : 'orig'}:${b.state}/${b.hp}`) };
    // the survivor: (mixed: now to phase 2) 900 frames in phase 2
    await emu.write(second.addr + 0x34, 16, 1900);
    const m2 = await measure(emu, ctx, { frames: 900, track: T, hp: () => [300, 1999], label: `${order}-survivor` });
    r.survivor = { frames: m2.frames, gameFrames: m2.gameFrames };
    r.secondKill = await kill(emu, ctx, T, second.addr, null, { label: `${order}-kill2` });
    // the rewards and the end of the fight: 600 frames, boxes dismissed
    const seen2 = { orb: new Set(), soul: new Set() };
    let control = null;
    for (let f = 0; f < 900; f += 10) {
      await scanRewards(emu, seen2);
      const st = (await emu.status()).aos;
      if (st.menuState === 1 && st.inputLock && f % 20 === 0) await emu.press('A', 2, 8);
      else must(await emu.run(10), 'after the last death');
      if (control === null && inControl(st) && f > 300) control = f;
      if (f === 300) {
        cen = await census(emu);
        r.leftAt300 = cen.filter((e) => BALORE_ROLES.has(e.role)).map((e) => `${e.role}@${hex(e.slot, 2)} s${e.state}`);
      }
    }
    trackSample(T, await census(emu), 99999);
    const cnt = await readCounters(emu);
    r.end = { orbs: seen2.orb.size, souls: seen2.soul.size, bossFlagBit6: ((await emu.read(GAME.bossFlags, 16)) >> 6) & 1, fightBit: ((await emu.read(GAME.globalFlags, 32)) & 2) !== 0, bossFlagsBefore: hex(g0.bossFlags, 4), control, dbt: await dbtState(emu) };
    r.counters = { calls: cnt.calls, overflow: cnt.overflow, fails: Object.fromEntries(cnt.recs.map((x) => [hex(x.body), { beam: x.beam.fail, flame: x.flame.fail, flare: x.flareA.fail + x.flareB.fail, beamAffine: x.beamAffine.fail, flareAffine: x.flareAffine.fail, beams: x.beam.att, flames: x.flame.att, embersFailed: x.emberBurn.fail + x.emberDie.fail, embers: x.emberBurn.att + x.emberDie.att }])) };
    r.track = summarize(T);
    await emu.screenshot(path.join(ctx.outDir, `${ctx.name}-deaths-${order}.png`));
    console.error(`[${ctx.name}] deaths ${order}: end ${JSON.stringify(r.end)} premature ${r.track.premature} left ${JSON.stringify(r.leftAt300)}`);
  }
}

async function planStress(emu, ctx, rep, seed) {
  await emu.loadState(ctx.s0);
  await emu.clearFail();
  await toughen(emu);
  const rnd = rng32(seed);
  const T = newTrack();
  await countersOn(emu);
  const total = ctx.stressFrames;
  const r = { seed, events: [] };
  let cen = await census(emu);
  const { orig, copy } = bodiesIn(cen);
  const targets = [orig, copy].filter(Boolean).sort(() => rnd() - 0.5);
  // schedule: random / bot blocks; HP pushed into phase 2 at 1/8 (both or one), kills at 3/8 and 5/8
  let phase2At = Math.floor(total * (0.08 + rnd() * 0.1));
  let kill1At = Math.floor(total * (0.3 + rnd() * 0.15));
  let kill2At = Math.floor(total * (0.55 + rnd() * 0.15));
  let n = 0;
  let killing = null;
  const mixedOnly = rnd() < 0.5;
  while (n < total) {
    const block = 300 + Math.floor(rnd() * 600);
    const useBot = rnd() < 0.5 || killing;
    const m = await measure(emu, ctx, {
      frames: block,
      track: T,
      rnd,
      label: `stress-${seed}`,
      mode: (cen2, st, k) => {
        const tk = killing && cen2.find((e) => e.addr === killing && e.role === 'body' && e.state !== 4);
        if (tk) return botKeysOn(tk, st, k);
        return useBot ? 'bot' : 'random';
      },
      hp: (b) => (killing && b.addr === killing ? [0, 1] : [300, null]),
    });
    n += m.frames;
    cen = await census(emu);
    const live = bodiesIn(cen).bs;
    if (phase2At !== null && n >= phase2At) {
      for (const b of live) if (!mixedOnly || b.addr === targets[0].addr) await emu.write(b.addr + 0x34, 16, 1000 + Math.floor(rnd() * 999));
      r.events.push({ n, what: mixedOnly ? 'one to phase 2' : 'both to phase 2' });
      phase2At = null;
    }
    if (kill1At !== null && n >= kill1At) {
      killing = targets[0].addr;
      r.events.push({ n, what: `kill ${targets[0].uid === COPY_UID ? 'copy' : 'orig'}` });
      kill1At = null;
    } else if (killing && !live.some((b) => b.addr === killing && b.state !== 4)) {
      r.events.push({ n, what: `killed ${hex(killing)}`, stray: stray(cen, new Set(live.filter((b) => b.addr !== killing).map((b) => b.addr))) });
      killing = null;
    }
    if (kill2At !== null && n >= kill2At && !killing && targets[1]) {
      killing = targets[1].addr;
      r.events.push({ n, what: `kill ${targets[1].uid === COPY_UID ? 'copy' : 'orig'}` });
      kill2At = null;
    }
    if (rnd() < 0.15) {
      const p = await pauseFor(emu, 30 + Math.floor(rnd() * 120));
      r.events.push({ n, what: 'pause', ...p });
    }
  }
  cen = await census(emu);
  const cnt = await readCounters(emu);
  r.frames = n;
  r.end = { bodies: bodiesIn(cen).bs.map((b) => `${b.uid === COPY_UID ? 'copy' : 'orig'}:${b.state}/${b.sub} hp ${b.hp}`), room: (await emu.status()).aos.room, baloreLeft: cen.filter((e) => BALORE_ROLES.has(e.role)).length, dbt: await dbtState(emu), bossFlagBit6: ((await emu.read(GAME.bossFlags, 16)) >> 6) & 1 };
  r.counters = { calls: cnt.calls, unknown: cnt.unknown, overflow: cnt.overflow, fails: cnt.recs.map((x) => ({ body: hex(x.body), beam: `${x.beam.fail}/${x.beam.att}`, flame: `${x.flame.fail}/${x.flame.att}`, flare: `${x.flareA.fail + x.flareB.fail}/${x.flareA.att + x.flareB.att}`, beamAffine: `${x.beamAffine.fail}/${x.beamAffine.att}`, flareAffine: `${x.flareAffine.fail}/${x.flareAffine.att}`, flamePart: x.flame.part })) };
  r.track = summarize(T);
  const report = await emu.report();
  r.watchdog = { result: report.result ?? report.report?.result, events: (report.events ?? []).slice(0, 5) };
  await emu.screenshot(path.join(ctx.outDir, `${ctx.name}-stress-${seed}.png`));
  (rep.stress ??= []).push(r);
  console.error(`[${ctx.name}] stress ${seed}: ${JSON.stringify(r.end)} premature ${r.track.premature} fails ${JSON.stringify(r.counters.fails)}`);
}

export async function runMech(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, '.gba');
  const outDir = safeOutDir(opts.out);
  const meta = readMeta(rom);
  const ctx = {
    name, outDir, romBuf: fs.readFileSync(rom), frames: Number(opts.frames ?? 3600), stressFrames: Number(opts['stress-frames'] ?? 12000),
    expectBodies: meta?.kind === 'gym' ? 1 : 2, s0: path.join(outDir, `${name}-s0.state`), pre: path.join(outDir, `${name}-pre.state`),
  };
  const plans = String(opts.plans ?? 'rate,damage,deaths,stress').split(',');
  const rep = { rom, name, kind: meta?.kind, instrumented: meta?.instrumented?.sites, plans, errors: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const t0 = Date.now();
  try {
    if (opts.reuse && fs.existsSync(ctx.s0)) rep.setup = { reused: true };
    else rep.setup = await setup(emu, rom, ctx);
    console.error(`[${name}] setup ${JSON.stringify(rep.setup)} ${(Date.now() - t0) / 1000}s`);
    for (const p of plans) {
      try {
        if (p === 'rate') await planRate(emu, ctx, rep);
        else if (p === 'damage') await planDamage(emu, ctx, rep);
        else if (p === 'deaths') await planDeaths(emu, ctx, rep);
        else if (p === 'stress') for (const s of String(opts.seeds ?? '1,2').split(',')) await planStress(emu, ctx, rep, Number(s));
        else if (p === 'overlap') {
          // both deaths overlap: the second is killed while the first is still dying (both fade together; the first
          // to reach his reward substate is deleted, the other gives the one orb and soul)
          await emu.loadState(ctx.s0);
          await emu.clearFail();
          await toughen(emu);
          const T = newTrack();
          let cen = await census(emu);
          const { orig, copy } = bodiesIn(cen);
          await countersOn(emu);
          for (const b of [orig, copy]) await emu.write(b.addr + 0x34, 16, 1900);
          await measure(emu, ctx, { frames: 600, track: T, hp: () => [300, 1999], label: 'overlap-before' });
          const seen = { orb: new Set(), soul: new Set() };
          const timeline = [];
          let killed1 = null;
          let killed2 = null;
          await measure(emu, ctx, {
            frames: 6000,
            track: T,
            label: 'overlap-kills',
            mode: (c, st, n) => {
              const t = c.find((e) => e.role === 'body' && e.state !== 4);
              return t ? botKeysOn(t, st, n) : n % 40 < 4 ? 'A' : 'none';
            },
            hp: () => [0, 1],
            stopWhen: async (c, st, n) => {
              const bs = c.filter((e) => e.role === 'body');
              const s = bs.map((b) => `${b.uid === COPY_UID ? 'C' : 'O'}${b.state}/${b.sub}`).join(' ');
              if (timeline.at(-1)?.s !== s) timeline.push({ n, s });
              if (killed1 === null && bs.some((b) => b.state === 4)) killed1 = n;
              if (killed2 === null && bs.length === 2 && bs.every((b) => b.state === 4)) killed2 = n;
              if (n % 4 === 0) await scanRewards(emu, seen);
              return killed1 !== null && bs.length === 0 && n > killed1 + 400;
            },
          });
          for (let f = 0; f < 600; f += 10) {
            await scanRewards(emu, seen);
            const st = (await emu.status()).aos;
            if (st.menuState === 1 && st.inputLock && f % 20 === 0) await emu.press('A', 2, 8);
            else must(await emu.run(10), 'overlap end');
          }
          cen = await census(emu);
          const cnt = await readCounters(emu);
          rep.overlap = {
            killed1, killed2, bothDyingAtOnce: killed2 !== null, timeline: timeline.slice(0, 40), orbs: seen.orb.size, souls: seen.soul.size,
            bossFlagBit6: ((await emu.read(GAME.bossFlags, 16)) >> 6) & 1, fightBit: ((await emu.read(GAME.globalFlags, 32)) & 2) !== 0, dbt: await dbtState(emu),
            left: cen.filter((e) => BALORE_ROLES.has(e.role)).map((e) => `${e.role}:${e.state}`), fails: cnt.recs.map((x) => ({ beam: x.beam.fail, flame: x.flame.fail, affine: x.beamAffine.fail + x.flareAffine.fail })), track: summarize(T),
          };
        } else if (p === 'reset') {
          // both in phase 2 with flames in particle slots, then a soft reset (A+B+SELECT+START); a new game back to
          // Balore must give a fresh double fight (no stale module state), whose phase 2 again loses no spawn
          await emu.loadState(ctx.s0);
          await emu.clearFail();
          await toughen(emu);
          await emu.config('allow-reset', 1);
          await alignToBand(emu, ctx, 'lo', 'step');
          const pre = await measure(emu, ctx, { frames: 400, hp: () => BANDS.lo.pin, label: 'reset-pre' });
          const partFlames = (await census(emu)).filter((e) => e.role === 'flame' && e.slot > 0x48).length;
          const before = await dbtState(emu);
          // the game's chord: SELECT+START held, then A+B added (all four at once opens the map first)
          await emu.keys('SELECT+START');
          await emu.run(5);
          await emu.keys('A+B+SELECT+START');
          await emu.run(20);
          await emu.keys('none');
          rep.resetEvents = ((await emu.report()).events ?? []).slice(-3);
          const st0 = (await emu.status()).aos;
          const ramAfterReset = await dbtState(emu);
          await newGameToControl(emu);
          const meta = readMeta(rom);
          const g = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
          const dir = await enterBossRoom(emu, g.target);
          await approach(emu, dir);
          const idle = await toIdle(emu, ctx);
          const fresh = await dbtState(emu);
          await countersOn(emu);
          await alignToBand(emu, ctx, 'lo', 'step');
          const cen0 = await census(emu);
          const m = await measure(emu, ctx, { frames: 1200, hp: () => BANDS.lo.pin, label: 'reset-post' });
          const cnt = await readCounters(emu);
          rep.reset = { preFrames: pre.frames, particleFlamesAtReset: partFlames, before, afterResetMenu: st0.gameState, ramAfterReset, idle, fresh, perBody: perBody(cnt, cen0, m.gameFrames), track: summarize(m.T) };
          await emu.config('allow-reset', 0);
        } else if (p === 'entryPause') {
          await emu.loadState(ctx.pre);
          await emu.clearFail();
          rep.entryPause = await toIdle(emu, ctx, { pauseAt: 20 });
          const cen = await census(emu);
          rep.entryPause.palette = paletteProblems(cen, await paletteState(emu), ctx.romBuf);
        }
      } catch (e) {
        rep.errors.push({ plan: p, error: e.stack || e.message });
        console.error(`[${name}] ${p}: ${e.message}`);
        await emu.clearFail().catch(() => {});
      }
      console.error(`[${name}] ${p} done ${(Date.now() - t0) / 1000}s`);
    }
  } catch (e) {
    rep.errors.push({ plan: 'setup', error: e.stack || e.message });
  } finally {
    const fin = await emu.close();
    rep.emulator = fin && { result: fin.result, fail: fin.fail, frames: fin.frames, events: fin.events?.slice(0, 8), watchdog: fin.watchdog };
    rep.seconds = (Date.now() - t0) / 1000;
  }
  const out = opts.json ? path.resolve(opts.json) : path.join(outDir, `${name}-mech.json`);
  fs.writeFileSync(out, JSON.stringify(rep, null, 1));
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  runMech(a).then(
    (r) => {
      console.log(JSON.stringify({ name: r.name, errors: r.errors.map((e) => `${e.plan}: ${e.error.split('\n')[0]}`), emulator: r.emulator, seconds: r.seconds }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
