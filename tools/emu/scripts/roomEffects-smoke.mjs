#!/usr/bin/env node
// tools/emu/scripts/roomEffects-smoke.mjs - DiamondSoul windy / bouncy arenas in the window-free emulator.
//
// For each gym target of a room-effect test ROM (roomEffects-roms.mjs, config windy or bouncy): from a new-game
// savestate, god mode, mailbox gym, walk through the boss door, follow the intro into the fight, play a probe for a
// while, kill the boss (mailbox bossHp 1 + a simple attack bot) and play the probe again. Every frame is sampled
// (player, core boss context, the module's RAM), and the checks below decide pass / fail:
//
//   gating     the effect never runs before the fight bit, in the antechamber, during the door walk-in or an intro
//              (input forced this or the last frame, an event), and only with the core's gate open
//   warm-up    the first frame with the effect has BC_ARMED = warm-up + 1 (or later, when the boss entity appears
//              later than the fight bit, e.g. Great Armor)
//   windy      phases follow calm (up to 120) / left 300 / calm 120 / right 300 / calm 120 ...; the X-speed change
//              has the wind's sign and one of the four strengths; jumps straight up drift with the wind (and not in
//              the calm); Soma's end-of-frame X speed follows the push on the ground
//   bouncy     a landing in the fight starts a bounce (rise at -4 px/frame), none before the warm-up or after the kill
//   kill       nothing runs after the killing blow (no live entity of the boss left) or once BossFlags has the bit
// Screenshots: arrival, intro, fight (with wind phase / bounce), after the kill.
//
//   node tools/emu/scripts/roomEffects-smoke.mjs --rom <re-*.gba> [--meta <json>] [--out <dir>]
//        [--targets greatArmor,bigGolem,balore] [--fight-frames 1300] [--no-kill] [--json <file>]
//   node tools/emu/scripts/roomEffects-smoke.mjs --rom <re-*-perEntry.gba> --per-entry 6 [--target greatArmor]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl } from './aos-flow.mjs';
import { BCG, ENEMY_IDS, FLAG_BITS, RM_PHASES, entitiesOf, enterFight, gymTo, hex, killBoss, step, towardsBoss } from './roomEffects-lib.mjs';

const WARMUP = 90;
const STRENGTHS = new Set([0x3000, 0x4a00, 0x1000, 0x2000]);
const CYCLE = { left: 300, calm1: 120, right: 300, calm2: 120 };
const BALORE_CUTSCENE = 0x080b6881;

/**
 * A sample is a new hook call when the module's last-call stamp (FrameCounter of the game frame whose dispatcher ran
 * it) differs from the previous sample's. The runner samples at VBlank; in a lag frame the game frame spans two
 * samples, and while the game freezes entities (a boss intro or death) no call happens, so the module's RAM keeps the
 * last call's values. markCalls() sets s.call on a sample sequence; ran() falls back to the stamp's distance.
 */
function markCalls(list) {
  let prev = null;
  for (const s of list) {
    s.call = prev === null ? s.ds.rm.lastFrame === s.f - 1 || s.ds.rm.lastFrame === s.f : s.ds.rm.lastFrame !== prev.ds.rm.lastFrame;
    prev = s;
  }
  return list;
}
const ran = (s) => (s.call !== undefined ? s.call : s.ds.rm.lastFrame === s.f - 1);
const activeNow = (s) => ran(s) && s.ds.rm.active === 1;

/** Run-length encoding of the wind phase over consecutive active frames: [[phase, length], ...]. */
function phaseRuns(samples) {
  const runs = [];
  let cur = null;
  for (const s of samples) {
    if (!activeNow(s)) {
      cur = null;
      runs.push(['-', 1]);
      continue;
    }
    const ph = RM_PHASES[s.ds.rm.phase] ?? String(s.ds.rm.phase);
    if (cur && cur[0] === ph) cur[1]++;
    else {
      cur = [ph, 1];
      runs.push(cur);
    }
  }
  // merge the inactive markers
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && last[0] === r[0] && r[0] === '-') last[1] += r[1];
    else out.push([...r]);
  }
  return out;
}

/** Checks a sequence of active phase runs against the cycle. Returns { ok, problems }. */
function checkCycle(runs) {
  const problems = [];
  const act = [];
  for (const r of runs) {
    if (r[0] === '-') break; // only the first uninterrupted active stretch
    act.push(r);
  }
  const want = ['calm', 'left', 'calm', 'right', 'calm', 'left', 'calm', 'right'];
  const len = { left: CYCLE.left, right: CYCLE.right };
  act.forEach((r, i) => {
    if (r[0] === 'paused') return;
    if (r[0] !== want[i]) problems.push(`run ${i}: ${r[0]} instead of ${want[i]}`);
    const last = i === act.length - 1;
    if (i === 0 && (r[1] > 120 || r[1] < 1) && !last) problems.push(`first calm ${r[1]} frames (want <= 120)`);
    else if (i > 0 && !last && r[0] === 'calm' && r[1] !== CYCLE.calm1) problems.push(`calm ${r[1]} frames (want ${CYCLE.calm1})`);
    else if (!last && len[r[0]] && r[1] !== len[r[0]]) problems.push(`${r[0]} ${r[1]} frames (want ${len[r[0]]})`);
  });
  return { ok: problems.length === 0 && act.length >= 3, problems, active: act };
}

export async function runRoomEffectsSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runRoomEffectsSmoke', args: opts }, () => runRoomEffectsSmokeLive(opts));
}

async function runRoomEffectsSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const meta = JSON.parse(fs.readFileSync(opts.meta ? path.resolve(opts.meta) : rom.replace(/\.gba$/i, '.json'), 'utf8'));
  const name = path.basename(rom, '.gba');
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  fs.mkdirSync(outDir, { recursive: true });
  const wanted = opts.targets ? String(opts.targets).split(',') : ['greatArmor', 'bigGolem', 'balore'];
  const fightFrames = Number(opts['fight-frames'] ?? 1300);
  const mode = /bouncy/.test(name) ? 'bouncy' : /windy/.test(name) ? 'windy' : String(opts.mode || 'windy');
  const emu = await AosEmu.start({ rom, outDir });
  const report = { rom, crc32: emu.ready.crc32, mode, targets: [] };
  const shot = async (rec, label) => {
    const f = `${name}-${rec.id}-${label}.png`;
    await emu.screenshot(f);
    rec.screenshots.push(emu.out(f));
  };
  try {
    await newGameToControl(emu, { reuse: true });
    const state = `${name}-control.state`;
    await emu.saveState(state);
    for (const id of wanted) {
      const rec = { id, mode, screenshots: [], checks: {}, notes: [] };
      report.targets.push(rec);
      try {
        const g = await gymTo(emu, state, id, meta);
        rec.antechamber = g.target.room;
        rec.bossRoom = g.target.bossRoom;
        await shot(rec, '1-arrived');
        const pre = [];
        // bouncy: a jump in the antechamber must not bounce
        if (mode === 'bouncy') {
          for (let i = 0; i < 70; i++) pre.push(await step(emu, i < 10 ? 'A' : 'none'));
        }
        const trace = [];
        let introShot = false;
        const f = await enterFight(emu, g, id, {
          onSample: (s, phase) => {
            s.phase = phase;
            trace.push(s);
          },
        });
        rec.enter = { fight: f.fight, frames: f.frames };
        if (!f.fight) {
          rec.error = 'the fight did not start';
          await shot(rec, 'x-nofight');
          continue;
        }
        // fight with the probe: windy = idle + a straight jump every 64 frames; bouncy = a jump every 120 frames
        const fight = [];
        const period = mode === 'windy' ? 64 : 120;
        let shotWind = { left: false, right: false };
        let shotBounce = false;
        // run the probe for fightFrames, and on until the effect ran minActive frames (a boss whose intro waits for
        // Soma, like Balore, first needs him to walk closer: while the module reports "intro", walk towards the boss)
        const minActive = Number(opts['min-active'] ?? 1100);
        const maxFrames = Number(opts['max-fight-frames'] ?? 4000);
        let activeCount = 0;
        const dir = towardsBoss(g.target);
        for (let i = 0; i < maxFrames && (i < fightFrames || activeCount < minActive); i++) {
          const st = emu.lastStatus.aos;
          const last = fight[fight.length - 1];
          let keys = 'none';
          if (st.menuState === 6) keys = i % 20 < 4 ? 'B' : 'none';
          else if (!inControl(st) && st.menuState === 1 && st.inputLock !== 0) keys = i % 12 < 2 ? 'A' : 'none';
          else if (last && last.ds.rm.down === 2 && !activeCount) keys = dir;
          else if (mode === 'windy' && i % period < 8) keys = 'A';
          // bouncy: a short tap (the bounce dies out), then a jump held for 90 frames (hold-jump bounces)
          else if (mode === 'bouncy' && (i % 240 < 6 || (i % 240 >= 120 && i % 240 < 210))) keys = 'A';
          const s = await step(emu, keys, { slots: i % 8 === 0 });
          s.phase = 'fight';
          s.keysA = keys.split('+').includes('A');
          if (s.slots) {
            s.boss = entitiesOf(s.slots, ENEMY_IDS[id]).map((e) => ({ slot: e.slot, update: e.update, state: e.state, hp: e.hp }));
            delete s.slots;
          }
          fight.push(s);
          if (s.ds.rm.active && s.ds.rm.lastFrame !== last?.ds.rm.lastFrame) activeCount++;
          if (!introShot && activeNow(s)) {
            introShot = true;
            await shot(rec, '2-effect-starts');
          }
          if (mode === 'windy' && activeNow(s) && !s.p.grounded) {
            const ph = RM_PHASES[s.ds.rm.phase];
            if ((ph === 'left' || ph === 'right') && !shotWind[ph]) {
              shotWind[ph] = true;
              await shot(rec, `3-wind-${ph}`);
            }
          }
          if (mode === 'bouncy' && !shotBounce && activeNow(s) && s.ds.rm.bFrames > 0 && s.ds.rm.bTimer > 4) {
            shotBounce = true;
            await shot(rec, '3-bounce');
          }
        }
        // kill the boss, then probe again
        let kill = null;
        const killTrace = [];
        if (opts.kill !== false) {
          kill = await killBoss(emu, id, { flagBit: FLAG_BITS[id], onSample: (s) => killTrace.push(s) });
          rec.kill = kill;
          await shot(rec, '4-after-kill');
          const post = [];
          for (let i = 0; i < 240; i++) {
            const st = emu.lastStatus.aos;
            const keys = !inControl(st) ? (i % 12 < 2 ? 'A' : 'none') : i % 80 < 8 ? 'A' : 'none';
            post.push(await step(emu, keys));
          }
          rec.post = { active: markCalls(post).filter(activeNow).length, delta: post.filter((s) => ran(s) && s.ds.rm.delta !== 0).length, bounces: post[post.length - 1].ds.rm.bounces - post[0].ds.rm.bounces };
        }
        rec.analysis = analyse({ id, mode, pre, trace, fight, killTrace, kill });
        Object.assign(rec.checks, rec.analysis.checks);
        if (rec.post) {
          rec.checks.nothingAfterKillProbe = rec.post.active === 0 && rec.post.delta === 0 && rec.post.bounces === 0;
        }
        rec.pass = Object.values(rec.checks).every(Boolean);
      } catch (e) {
        rec.error = e.message;
        rec.pass = false;
        try {
          await shot(rec, 'x-error');
        } catch {
          /* runner gone */
        }
      }
    }
  } finally {
    report.emulator = await emu.close();
  }
  report.pass = report.targets.length > 0 && report.targets.every((t) => t.pass) && report.emulator?.result === 'ok';
  return report;
}

function analyse({ id, mode, pre, trace, fight, killTrace, kill }) {
  markCalls([...pre, ...trace, ...fight, ...killTrace]);
  const all = [...pre, ...trace, ...fight];
  const checks = {};
  const facts = {};
  // gating: never before the fight bit, never with a closed gate, never in the antechamber
  // (the gates and BC_ARMED are written by the same dispatcher call as the module's state: consistent with it)
  const bad = all.filter((s) => activeNow(s) && (!(s.ds.gates & BCG.fight) || !(s.ds.gates & BCG.eligible) || s.ds.armed <= WARMUP || s.phase === 'walk'));
  checks.neverOutsideTheFight = bad.length === 0;
  facts.badFrames = bad.slice(0, 5).map((s) => ({ f: s.f, fight: s.fight, gates: hex(s.ds.gates, 2), armed: s.ds.armed, phase: s.phase }));
  facts.forcedFrames = all.filter((s) => s.ds.gates & BCG.forced).length;
  facts.activeWhileForced = all.filter((s) => activeNow(s) && s.ds.gates & BCG.forced).length;
  checks.neverWhileInputForced = facts.activeWhileForced === 0;
  facts.walkFrames = all.filter((s) => s.phase === 'walk').length;
  facts.activeBeforeFightBit = all.filter((s) => activeNow(s) && !s.fight).length;
  // Balore: his cutscene entity (update BaloreCutscene) is checked separately
  if (id === 'balore') {
    const cut = fight.filter((s) => s.boss && s.boss.some((b) => b.update === BALORE_CUTSCENE));
    facts.baloreCutsceneSamples = cut.length;
    facts.baloreCutsceneActive = cut.filter(activeNow).length;
  }
  const first = fight.findIndex(activeNow);
  const firstAll = all.findIndex(activeNow);
  checks.effectStarts = first >= 0 || firstAll >= 0;
  const f0 = all[firstAll];
  if (f0) {
    facts.firstActive = { frameInTrace: firstAll, armed: f0.ds.armed, sinceEligible: null };
    checks.warmupRespected = f0.ds.armed >= WARMUP + 1;
    facts.firstActive.armedExactly91 = f0.ds.armed === WARMUP + 1;
  }
  const active = all.filter(activeNow);
  facts.activeFrames = active.length;
  const lag = {};
  for (const s of [...all, ...killTrace]) lag[s.f - s.ds.rm.lastFrame] = (lag[s.f - s.ds.rm.lastFrame] ?? 0) + 1;
  facts.hookLag = Object.fromEntries(Object.entries(lag).sort((a, b) => b[1] - a[1]).slice(0, 6));
  if (kill?.killFrame != null) facts.killWindow = killTrace.slice(Math.max(0, kill.killFrame - 2), kill.killFrame + 4).map((s) => ({ f: s.f, last: s.ds.rm.lastFrame, active: s.ds.rm.active, gates: hex(s.ds.gates, 2), menu: s.menu, fight: s.fight, flags: hex(s.bossFlags, 4) }));
  if (mode === 'windy') {
    const runs = phaseRuns(all.slice(Math.max(0, firstAll)));
    const cyc = checkCycle(runs);
    facts.phaseRuns = runs.slice(0, 12);
    facts.cycleProblems = cyc.problems;
    checks.windCycle = cyc.ok;
    const wrongSign = active.filter((s) => {
      const ph = RM_PHASES[s.ds.rm.phase];
      const d = s.ds.rm.delta;
      if (ph === 'left') return d > 0 || (d !== 0 && !STRENGTHS.has(-d));
      if (ph === 'right') return d < 0 || (d !== 0 && !STRENGTHS.has(d));
      return d !== 0;
    });
    checks.windDeltaSignAndStrength = wrongSign.length === 0;
    facts.deltaStrengths = [...new Set(active.map((s) => Math.abs(s.ds.rm.delta)).filter(Boolean))].map((v) => hex(v, 4));
    // physics: straight-up jumps (no direction held) drift with the wind
    const jumps = [];
    let cur = null;
    const phaseOf = (x) => (activeNow(x) || (!x.call && x.ds.rm.active) ? RM_PHASES[x.ds.rm.phase] : 'inactive');
    for (let i = 1; i < fight.length; i++) {
      const s = fight[i];
      if (!s.p.grounded && fight[i - 1].p.grounded) cur = { i, start: fight[i - 1].p.x, frames: [], hit: false };
      if (cur) {
        cur.frames.push(s);
        if (s.p.flags & 0x80) cur.hit = true;
        if (s.p.grounded) {
          const phases = new Set(cur.frames.map(phaseOf));
          const before = new Set(fight.slice(Math.max(0, cur.i - 24), cur.i).map(phaseOf));
          // a jump counts for a phase only when the whole airtime had that phase; a calm jump also needs a calm
          // (or no) wind for 24 frames before the takeoff, so no momentum from a gust is left
          let ph = phases.size === 1 ? [...phases][0] : 'mixed';
          if ((ph === 'calm' || ph === 'inactive') && [...before].some((p) => p === 'left' || p === 'right')) ph = 'mixed';
          jumps.push({ phase: ph, dx: s.p.x - cur.start, frames: cur.frames.length, hit: cur.hit });
          cur = null;
        }
      }
    }
    facts.jumps = jumps;
    const clean = jumps.filter((j) => !j.hit && j.frames >= 10);
    const left = clean.filter((j) => j.phase === 'left');
    const right = clean.filter((j) => j.phase === 'right');
    const calm = clean.filter((j) => j.phase === 'calm');
    facts.inactiveJumps = clean.filter((j) => j.phase === 'inactive').map((j) => j.dx);
    facts.mixedJumps = clean.filter((j) => j.phase === 'mixed').map((j) => j.dx);
    facts.jumpDrift = {
      left: left.map((j) => j.dx),
      right: right.map((j) => j.dx),
      calm: calm.map((j) => j.dx),
    };
    // a jump against a wall the wind pushed Soma into stays put (dx 0), so: never against the wind, and at least one
    // jump per direction that moved 8 px or more (both directions when the arena lets him)
    checks.jumpsDriftWithTheWind =
      left.length > 0 && right.length > 0 && left.every((j) => j.dx <= 0) && right.every((j) => j.dx >= 0) && (left.some((j) => j.dx <= -8) || right.some((j) => j.dx >= 8));
    facts.jumpsBothDirectionsMoved = left.some((j) => j.dx <= -8) && right.some((j) => j.dx >= 8);
    checks.calmJumpsStayPut = calm.every((j) => Math.abs(j.dx) <= 2);
    // end-of-frame X speed on the ground, idle, while the wind pushes: the push is visible in Soma's speed
    const ground = active.filter((s) => s.p.grounded && s.ds.rm.delta !== 0 && !(s.p.flags & 0x80));
    facts.groundPushFrames = ground.length;
    facts.groundVxEqualsPush = ground.filter((s) => s.p.vx === s.ds.rm.delta).length;
    facts.groundXMovedDuringPush = (() => {
      let moved = 0;
      for (let i = 1; i < fight.length; i++) if (activeNow(fight[i]) && fight[i].p.grounded && fight[i - 1].p.grounded && fight[i].ds.rm.delta !== 0 && fight[i].p.x !== fight[i - 1].p.x) moved++;
      return moved;
    })();
    facts.dust = (fight[fight.length - 1]?.ds.rm.dust ?? 0) - (trace[0]?.ds.rm.dust ?? 0);
    checks.dustShown = facts.dust > 0;
  } else {
    // bouncy: landings in the fight with the effect active bounce; a jump in the antechamber does not
    facts.preBounces = pre.length ? pre[pre.length - 1].ds.rm.bounces - pre[0].ds.rm.bounces : null;
    checks.noBounceInTheAntechamber = !pre.length || facts.preBounces === 0;
    const landings = [];
    for (let i = 1; i < fight.length; i++) {
      const s = fight[i];
      if (s.p.grounded || !fight[i - 1]) continue;
      if (s.ds.rm.bFrames > 0 && s.ds.rm.bTimer === 1 && activeNow(s)) landings.push({ i, landVy: s.ds.rm.landVy, len: s.ds.rm.bFrames, vy: s.p.vy, held: s.keysA === true });
    }
    facts.bouncesStarted = landings.length;
    facts.bounceSamples = landings.slice(0, 6);
    checks.landingsBounce = landings.length > 0;
    checks.bounceRisesAt4px = landings.every((b) => b.vy === -0x40000);
    // every bounce length = 4 * px - 6 of the landing speed
    checks.bounceLength = landings.every((b) => b.len === Math.min(255, 4 * (b.landVy >> 16) - 6));
    // holding jump through the landing: the landing speed is at least 3 px/frame, so the bounce rises 6+ frames
    const held = landings.filter((b) => b.held);
    facts.heldBounces = held.length;
    checks.holdJumpKeepsBouncing = held.length >= 2 && held.every((b) => b.landVy >= 0x30000 && b.len >= 6);
    const counted = (fight[fight.length - 1]?.ds.rm.bounces ?? 0) - (trace[0]?.ds.rm.bounces ?? 0);
    facts.bounceCounter = counted;
    const beforeActive = all.slice(0, Math.max(0, firstAll)).filter((s) => s.ds.rm.bFrames > 0).length;
    checks.noBounceBeforeTheWarmup = beforeActive === 0;
  }
  if (kill) {
    const k = kill.killFrame;
    // the call of the game frame with the killing blow ran before the blow (the hook runs before the room entities);
    // every later call must find the boss down
    const killIter = k === null ? null : killTrace[k].ds.rm.lastFrame;
    const afterKill = k === null ? [] : killTrace.filter((s) => activeNow(s) && s.ds.rm.lastFrame > killIter);
    const flagIter = kill.flagFrame === null ? null : killTrace[kill.flagFrame].ds.rm.lastFrame;
    const afterFlag = flagIter === null ? [] : killTrace.filter((s) => activeNow(s) && s.ds.rm.lastFrame > flagIter);
    const downCalls = k === null ? [] : killTrace.filter((s) => s.call && s.ds.rm.lastFrame > killIter && s.ds.rm.down === 1);
    facts.kill = { killFrame: k, fightOff: kill.fightOffFrame, flag: kill.flagFrame, framesFromKillToFlag: k !== null && kill.flagFrame !== null ? kill.flagFrame - k : null, activeAfterKillingBlow: afterKill.length, activeAfterFlag: afterFlag.length, callsSeeingBossDown: downCalls.length };
    checks.bossKilled = k !== null && kill.flagFrame !== null;
    checks.stopsAtTheKillingBlow = k !== null && afterKill.length === 0;
    checks.nothingOnceDefeated = kill.flagFrame !== null && afterFlag.length === 0;
  }
  return { checks, facts };
}

/**
 * The test option "roll windy-or-bouncy again on every entry" (ROM built with config perEntry): the ROM picks the
 * effect when the visit starts, from the core's private PRNG. From one new-game state, `runs` times: load, seed the
 * PRNG differently (as a different power-on would), gym to the target, walk in, read the visit's mode once the
 * effect runs. Passes when every visit got windy or bouncy and both were seen.
 */
export async function runPerEntry(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runPerEntry', args: opts }, () => runPerEntryLive(opts));
}

async function runPerEntryLive(opts) {
  const rom = path.resolve(opts.rom);
  const meta = JSON.parse(fs.readFileSync(rom.replace(/.gba$/i, '.json'), 'utf8'));
  const name = path.basename(rom, '.gba');
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-perentry`));
  fs.mkdirSync(outDir, { recursive: true });
  const target = String(opts.target || 'greatArmor');
  const runs = Number(opts['per-entry'] || 6);
  const emu = await AosEmu.start({ rom, outDir });
  const visits = [];
  try {
    await newGameToControl(emu, { reuse: true });
    const state = `${name}-control.state`;
    await emu.saveState(state);
    for (let k = 0; k < runs; k++) {
      const g = await gymTo(emu, state, target, meta);
      await emu.write(0x0203f018, 32, (0x9e3779b9 * (k + 1)) >>> 0 || 1); // CORE_PRNG
      const f = await enterFight(emu, g, target);
      let s = null;
      for (let i = 0; i < 400 && !(s && activeNow(s)); i++) {
        s = await step(emu, 'none');
        s.call = true;
      }
      visits.push({ run: k, fight: f.fight, mode: s?.ds.rm.mode, phase: RM_PHASES[s?.ds.rm.phase], active: s?.ds.rm.active });
    }
  } finally {
    var emulator = await emu.close();
  }
  const modes = visits.map((v) => v.mode);
  return { rom, target, visits, pass: modes.every((m) => m === 1 || m === 2) && modes.includes(1) && modes.includes(2) && emulator?.result === 'ok', emulator: emulator && { result: emulator.result, fail: emulator.fail } };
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
  if (args['no-kill']) args.kill = false;
  if (args['per-entry']) {
    runPerEntry(args).then(
      (r) => {
        if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
        console.log(JSON.stringify(r));
        process.exitCode = r.pass ? 0 : 2;
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  } else runRoomEffectsSmoke(args).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const t of r.targets) console.log(JSON.stringify({ id: t.id, mode: t.mode, pass: t.pass, error: t.error, checks: t.checks, facts: t.analysis && { ...t.analysis.facts, jumps: undefined, phaseRuns: t.analysis.facts.phaseRuns }, post: t.post }));
      console.log(JSON.stringify({ pass: r.pass, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots } }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
