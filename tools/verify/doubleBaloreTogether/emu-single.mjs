#!/usr/bin/env node
// Verifier (Double Balore (both at once)), window-free emulator (tools/emu):
//   1. "single": the mod on but no copy (its option block's spawn tries set to 0 in a scratch copy of the ROM: the
//      spawn-refused fallback, and the state the gym's B leaves before the copy) must fight EXACTLY like a ROM without
//      the mod (gym only): same inputs, frame by frame from the first body on, through phase 1, phase 2 and the death:
//      Balore's palette entries (pointers, row bytes, OBJ palette buffer colours) and his entities (state, substate,
//      HP, entry, flags) must be identical. Guards A and B are always active, so this checks they are transparent.
//   2. "owners": with the copy (defaults) in phase 2, which entity the floor flames (0x080B5225) and eye beams
//      (0x080B53F9) name at +0x18 (the throttle's turn / flame waits look for the other BODY there).
// Usage: AOS_ROM=... node tools/verify/doubleBaloreTogether/emu-single.mjs --out <scratch dir> [--plans single,owners]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { buildRoms, chaseAndHit, enterBossRoom, gymTo, hex, must, parseArgs, readMeta, readOptions, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { baloreCensus } from '../../emu/scripts/doubleBalore-spike-lib.mjs';

const UPDATE = 0x080b5dc1;
const SWEEP = 0x080b53f9;
const FLAME = 0x080b5225;
const FLARE = 0x080b5095;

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
}

async function snapshot(emu) {
  const ptrs = (await emu.readBytes(0x020003e0, 16)).toString('hex');
  const rows = (await emu.readBytes(0x020003f0, 4)).toString('hex');
  const buf = (await emu.readBytes(0x02011ddc + 0x0a * 32, 4 * 32)).toString('hex');
  const c = await baloreCensus(emu);
  const ents = c.entities
    .filter((e) => ['body', 'pupil', 'mirrorHalf', 'part3', 'handCtl', 'handArm', 'p2Beam', 'p2Orb', 'p2Child'].includes(e.role))
    .map((e) => `${e.role}:${e.state}/${e.sub}:hp${e.role === 'body' ? e.hp : ''}:p${e.pal2c}:f${e.f58}:x${e.x}`)
    .sort()
    .join('|');
  const tick = await emu.read(0x0203f01c, 32); // core ticks: game frames processed (a lag frame does not count)
  return { tick, ptrs, rows, buf, ents, bodies: c.bodies.length };
}

/** New game -> gym -> Balore -> a scripted fight; returns the per-frame log from the first body on. */
async function scriptedFight(rom, outDir, { frames = 2600 } = {}) {
  const emu = await AosEmu.start({ rom, outDir });
  const meta = readMeta(rom);
  const log = [];
  let firstBody = null;
  try {
    await newGameToControl(emu);
    const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
    const dir = await enterBossRoom(emu, a.target);
    await approach(emu, dir);
    // wait (frame by frame, no input but the box-closer) for his body
    for (let f = 0; f < 6000 && firstBody === null; f++) {
      const c = await baloreCensus(emu);
      if (c.bodies.length) firstBody = f;
      else {
        const st = emu.lastStatus?.aos;
        if (st && st.menuState === 6) await emu.press('B', 4, 20);
        else must(await emu.run(1), 'wait body');
      }
    }
    if (firstBody === null) throw new Error('no Balore body');
    let n = 0;
    let killedAt = null;
    await chaseAndHit(emu, {
      step: 1,
      maxFrames: frames,
      pick: (es) => es.find((e) => e.update === UPDATE && e.state !== 4) ?? null,
      done: async (es) => {
        const b = es.find((e) => e.update === UPDATE);
        if (b) {
          if (n < 700 && b.hp < 2100 && b.hp > 0) await emu.write(b.addr + 0x34, 16, 2300);
          if (n === 700) await emu.write(b.addr + 0x34, 16, 1900);
          if (n > 700 && n < 1700 && b.hp < 300 && b.hp > 0) await emu.write(b.addr + 0x34, 16, 500);
          if (n >= 1700 && b.state !== 4 && b.hp > 1) await emu.write(b.addr + 0x34, 16, 1);
          if (b.state === 4 && killedAt === null) killedAt = n;
        }
        log.push({ n, ...(await snapshot(emu)) });
        n++;
        return false;
      },
    });
    await toughen(emu);
    return { firstBody, killedAt, log, end: await emu.report() };
  } finally {
    await emu.close();
  }
}

/**
 * With the copy: phase 2 for both, then who the flames / eye beams / flares name at +0x18, and how many eye beams each
 * of the two starts (fairness of the throttle's turn-taking). HP held at >= hpFloor (1200: the 128-frame beam cycle).
 */
async function owners(rom, outDir, frames = 1500, hpFloor = 600) {
  const emu = await AosEmu.start({ rom, outDir });
  const meta = readMeta(rom);
  const seen = { flame: {}, sweep: {}, flare: {} };
  const perBody = { orig: 0, copy: 0, overlapFrames: 0, longestCopyGap: 0, longestOrigGap: 0 };
  let prevSweeps = new Set();
  const lastStart = { orig: 0, copy: 0 };
  const ramBase = 0x0203f380;
  try {
    await newGameToControl(emu);
    const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
    const dir = await enterBossRoom(emu, a.target);
    await approach(emu, dir);
    let both = false;
    for (let f = 0; f < 6000 && !both; f++) {
      const c = await baloreCensus(emu);
      both = c.bodies.length === 2 && c.bodies.every((b) => b.state === 2);
      const st = emu.lastStatus?.aos;
      if (st && st.menuState === 6) await emu.press('B', 4, 20);
      else must(await emu.run(1), 'wait both');
    }
    if (!both) throw new Error('two idle bodies never seen');
    let n = 0;
    await chaseAndHit(emu, {
      step: 2,
      maxFrames: frames,
      pick: (es) => es.find((e) => e.update === UPDATE && e.state !== 4) ?? null,
      done: async () => {
        const es = (await baloreCensus(emu)).entities; // with +0x18 (roomEntities has no w18)
        const bodies = es.filter((e) => e.update === UPDATE);
        for (const b of bodies) if (n < 4 || (b.hp < hpFloor && b.hp > 0)) await emu.write(b.addr + 0x34, 16, n < 4 ? (hpFloor >= 1000 ? 1900 : 900) : hpFloor + 300);
        const bodyAddrs = new Set(bodies.map((b) => b.addr));
        const roleOf = (addr) => (bodies.find((b) => b.addr === addr)?.uid === 0x3c ? 'copy' : 'orig');
        const sw = es.filter((e) => e.update === SWEEP);
        const nowSweeps = new Set(sw.map((e) => e.addr));
        for (const e of sw) {
          if (prevSweeps.has(e.addr)) continue;
          const r = roleOf(e.w18);
          perBody[r]++;
          const gapKey = r === 'copy' ? 'longestCopyGap' : 'longestOrigGap';
          if (lastStart[r]) perBody[gapKey] = Math.max(perBody[gapKey], n - lastStart[r]);
          lastStart[r] = n;
        }
        if (new Set(sw.map((e) => roleOf(e.w18))).size === 2) perBody.overlapFrames += 2;
        prevSweeps = nowSweeps;
        // where each body is: state/substate histogram, frames at the hold value in phase-2 substate 1 (waiting to fire),
        // the module's wait counters (DBTR_WAITO / WAITC, u16: frames since the beam came due) and longest waits
        perBody.states ??= { orig: {}, copy: {} };
        perBody.waitingFrames ??= { orig: 0, copy: 0 };
        perBody.maxHoldCounter ??= { orig: 0, copy: 0 };
        for (const b of bodies) {
          const r = b.uid === 0x3c ? 'copy' : 'orig';
          const k = `${b.state}/${b.sub}`;
          perBody.states[r][k] = (perBody.states[r][k] ?? 0) + 2;
          if (b.state === 3 && b.sub === 1 && b.timer <= 2) perBody.waitingFrames[r] += 2;
        }
        const hc = await emu.readBytes(ramBase + 0x24, 12);
        perBody.maxHoldCounter.orig = Math.max(perBody.maxHoldCounter.orig, hc.readUInt16LE(0));
        perBody.maxHoldCounter.copy = Math.max(perBody.maxHoldCounter.copy, hc.readUInt16LE(2));
        perBody.ramBeams = { orig: hc.readUInt16LE(4), copy: hc.readUInt16LE(6) };
        perBody.ramMaxWait = { orig: hc.readUInt16LE(8), copy: hc.readUInt16LE(10) };
        const sweeps = new Set(es.filter((e) => e.update === SWEEP).map((e) => e.addr));
        const flares = new Set(es.filter((e) => e.update === FLARE).map((e) => e.addr));
        const kind = (w) => (bodyAddrs.has(w) ? 'body' : sweeps.has(w) ? 'eyeBeam' : flares.has(w) ? 'flare' : w === 0 ? 'zero' : 'other');
        for (const e of es) {
          const k = e.update === FLAME ? 'flame' : e.update === SWEEP ? 'sweep' : e.update === FLARE ? 'flare' : null;
          if (k) seen[k][kind(e.w18)] = (seen[k][kind(e.w18)] ?? 0) + 1;
        }
        n += 2;
        return false;
      },
    });
    const ram = await emu.readBytes(ramBase, 0x24);
    const end = await emu.report();
    return { seen, perBody, holds: ram.readUInt16LE(0x12), events: hex(ram.readUInt32LE(0x0c)), peak: ram[0x19], end: { result: end.result, fail: end.fail, frames: end.frames, slots: end.slots } };
  } finally {
    await emu.close();
  }
}

const args = parseArgs(process.argv.slice(2));
const out = path.resolve(args.out);
fs.mkdirSync(out, { recursive: true });
const plans = String(args.plans ?? 'single,owners').split(',');
const report = {};
const built = await buildRoms({
  out,
  builds: [
    { base: 'vanilla', name: 'v-dbt', mods: { doubleBaloreTogether: {} } },
    { base: 'vanilla', name: 'v-dbt-strict', mods: { doubleBaloreTogether: { throttle: 'strict' } } },
    { base: 'vanilla', name: 'v-gymonly', mods: {} },
    ...(plans.includes('fairness') ? ['light', 'off'].map((t) => ({ base: 'vanilla', name: `v-dbt-${t}`, mods: { doubleBaloreTogether: { throttle: t } } })) : []),
  ],
});
const romOf = (name) => built.find((b) => b.name === name).file;
// scratch copy with the spawn tries set to 0 (option block DBTO_TRIES = +0x15)
const opt = readOptions(romOf('v-dbt'), 'doubleBaloreTogether', 'dbt_opts', 0x28);
const single = path.join(out, 'v-dbt-notries.gba');
const buf = fs.readFileSync(romOf('v-dbt'));
buf[opt.addr - 0x08000000 + 0x15] = 0;
fs.writeFileSync(single, buf);
fs.copyFileSync(romOf('v-dbt').replace(/\.gba$/, '.json'), single.replace(/\.gba$/, '.json'));

if (plans.includes('single')) {
  const A = await scriptedFight(single, path.join(out, 'A'));
  const B = await scriptedFight(romOf('v-gymonly'), path.join(out, 'B'));
  const len = Math.min(A.log.length, B.log.length);
  let first = null;
  for (let i = 0; i < len && first === null; i++) {
    for (const k of ['ptrs', 'rows', 'buf', 'ents']) if (A.log[i][k] !== B.log[i][k]) first = { n: i, key: k, A: A.log[i][k].slice(0, 400), B: B.log[i][k].slice(0, 400) };
  }
  const phases = (L) => ({ p2At: L.findIndex((x) => /body:3\//.test(x.ents)), deathAt: L.findIndex((x) => /body:4\//.test(x.ents)), goneAt: L.findIndex((x, i) => i > 1700 && x.bodies === 0), maxBodies: Math.max(...L.map((x) => x.bodies)) });
  // aligned by game frame (core tick) instead of emulator frame: a lag frame in one ROM shifts the other by one
  const byTick = (L) => {
    const m = new Map();
    for (const x of L) if (!m.has(x.tick)) m.set(x.tick, x);
    return m;
  };
  const lags = (L) => L.filter((x, i) => i > 0 && x.tick === L[i - 1].tick).map((x) => x.n);
  const mA = byTick(A.log);
  const mB = byTick(B.log);
  const diffs = { ptrs: 0, rows: 0, buf: 0, ents: 0 };
  let firstTick = null;
  let common = 0;
  for (const [t, a] of mA) {
    const b = mB.get(t);
    if (!b) continue;
    common++;
    for (const k of Object.keys(diffs)) if (a[k] !== b[k]) {
      diffs[k]++;
      if (firstTick === null) firstTick = { tick: t, nA: a.n, nB: b.n, key: k, A: a[k].slice(0, 300), B: b[k].slice(0, 300) };
    }
  }
  const lagA = lags(A.log);
  const lagB = lags(B.log);
  report.single = {
    frames: len, firstBodyA: A.firstBody, firstBodyB: B.firstBody, killedA: A.killedAt, killedB: B.killedAt, phasesA: phases(A.log), phasesB: phases(B.log),
    identicalByEmuFrame: first === null, firstDifferenceByEmuFrame: first,
    commonTicks: common, diffsByTick: diffs, firstDifferenceByTick: firstTick,
    stalledFramesA: { count: lagA.length, first: lagA.slice(0, 20) }, stalledFramesB: { count: lagB.length, first: lagB.slice(0, 20) },
    endA: A.end.result, endB: B.end.result,
  };
  console.log(JSON.stringify(report.single, null, 1));
}
if (plans.includes('owners')) {
  report.owners = await owners(romOf('v-dbt'), path.join(out, 'C'));
  report.ownersStrict = await owners(romOf('v-dbt-strict'), path.join(out, 'D'));
  console.log(JSON.stringify({ owners: report.owners, ownersStrict: report.ownersStrict }, null, 1));
}
if (plans.includes('fairness')) {
  report.fairness = {};
  const cases = [
    ['normal hp>=1200', 'v-dbt', 1200],
    ['light hp>=1200', 'v-dbt-light', 1200],
    ['strict hp>=1200', 'v-dbt-strict', 1200],
    ['off hp>=1200', 'v-dbt-off', 1200],
    ['normal hp<=999', 'v-dbt', 300],
    ['light hp<=999', 'v-dbt-light', 300],
    ['strict hp<=999', 'v-dbt-strict', 300],
  ].filter(([label]) => !args.cases || String(args.cases).split(',').includes(label.split(' ')[0] + (label.includes('<=') ? '-low' : '-high')));
  for (const [label, name, floor] of cases) {
    const r = await owners(romOf(name), path.join(out, `F-${name}-${floor}`), 3600, floor);
    report.fairness[label] = { perBody: r.perBody, holds: r.holds, peak: r.peak, events: r.events, end: r.end };
    console.log(JSON.stringify({ [label]: report.fairness[label] }));
  }
}
fs.writeFileSync(path.join(out, 'emu-single-report.json'), JSON.stringify(report, null, 1));
// scratch ROMs and states go; the JSON report stays
for (const f of fs.readdirSync(out)) if (/\.(gba|state|raw)$/.test(f)) fs.rmSync(path.join(out, f), { force: true });
