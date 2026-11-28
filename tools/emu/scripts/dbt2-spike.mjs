#!/usr/bin/env node
// tools/emu/scripts/dbt2-spike.mjs - experiments of the phase-2 spike for a TRUE simultaneous Double Balore (research
// only; docs/re/diamond/double-balore-phase2.md). Window-free emulator (tools/emu), scratch ROMs from
// dbt2-spike-roms.mjs (instrumented copies *-i.gba: dbt2-spike-lib.mjs).
//
// setup: new game, god mode, gym route to Balore, his entry (both bodies with the mod) until every body idles in
//        state 2 (savestate s0); then for each HP band every body's HP is set and held (hi = 1999, a beam every 128
//        frames; lo = 999, every 80) until every body is in phase 2 (state 3; savestate s2-<band>).
// run <mode>:<band>[:<proto>]: from s2-<band>, N frames (default 3600) with
//        mode  still (no input) | moving (a chase-and-hit bot: Soma walks and swings, hit-stop included)
//        proto (prototypes, RAM switches of the instrumentation; '+'-joined):
//              fb<N>     particle fallback for Balore's phase-2 room spawns, keeping N particle slots free
//              flaresP   his flares from the particle range first
//              allP      every Balore phase-2 spawn from the particle range first
//              retire    the hidden phase-2 fists (hand state 9 -> 10) and their arms (-> 3) leave through their exits
//        Measured: per body (instrumented GetEntitySlot): flares, eye beams, floor flames, embers attempted / failed /
//        given a particle slot; affine failures of flares / beams; every 15 frames a census of the room and particle
//        slots by update function (hitbox flag +0x72 bit 0), Balore's attacks alive per body, two beams alive; every
//        30 frames affine matrices, OAM, VRAM slots, the four room palettes (pointer, row byte, drawn users, colours
//        against the palette data); lag frames (game frame counter 0x02000000 against emulated frames) and entity
//        frames (DiamondSoul core ticks 0x0203F01C, which stop while entities are frozen); screenshots.
//
//   node tools/emu/scripts/dbt2-spike.mjs --rom <x-i.gba> --out <dir> [--shots <dir>] [--runs still:hi,moving:hi,...]
//        [--frames 3600] [--bands hi,lo]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { inControl, newGameToControl } from './aos-flow.mjs';
import { enterBossRoom, gymTo, hex, montage, must, parseArgs, readMeta, safeOutDir, toughen } from './juliusTwin-lib.mjs';
import { oamUse, resources } from './doubleBalore-spike-lib.mjs';
import { CALLERS, UPDATE_NAMES, readCounters, resetCounters, setFlags, slotCensus } from './dbt2-spike-lib.mjs';

const B = Object.freeze({ body: 0x080b5dc1, hand: 0x080b4c7d, arm: 0x080b4a29, flare: 0x080b5095, beam: 0x080b53f9, flame: 0x080b5225, uid: 0x3c, pal: 0x0820b92c });
const BANDS = { hi: 1999, lo: 999 };
const TICKS = 0x0203f01c;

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

const bodiesOf = (cen) => cen.filter((e) => e.update === B.body && e.slot <= 0x48);
const roleOf = (b) => (b.uid === B.uid ? 'copy' : 'orig');
/** OAM entries the game filled this frame (an unused entry is attr0 0, attr1 0x01E0: x 480, off screen). */
function oamUsed(oam) {
  let n = 0;
  for (let j = 0; j < 128; j++) if (!(oam.readUInt16LE(j * 8) === 0 && oam.readUInt16LE(j * 8 + 2) === 0x1e0)) n++;
  return n;
}

export async function bodies(emu) {
  const cen = await slotCensus(emu);
  const bs = bodiesOf(cen);
  for (const b of bs) b.uid = await emu.read(b.addr + 0x37, 8);
  return { cen, bs };
}

async function pinHp(emu, bs, hp) {
  for (const b of bs) {
    if (b.state === 4) continue;
    if (b.hp < hp - 100 || b.hp > hp) await emu.write(b.addr + 0x34, 16, hp);
  }
}

export async function setup(emu, rom, outDir, bands, two) {
  const meta = readMeta(rom);
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
  const dir = await enterBossRoom(emu, a.target);
  await approach(emu, dir);
  let ok = false;
  for (let f = 0; f < 6000; f++) {
    const { bs } = await bodies(emu);
    if (bs.length >= (two ? 2 : 1) && bs.every((b) => b.state === 2) && f > 60) {
      ok = true;
      break;
    }
    const st = emu.lastStatus?.aos;
    if (st && st.menuState === 6) await emu.press('B', 4, 20);
    else must(await emu.run(1), 'entry');
  }
  if (!ok) throw new Error('bodies never idle in state 2');
  await toughen(emu);
  must(await emu.run(30), 'settle');
  const s0 = path.join(outDir, 's0.state');
  await emu.saveState(s0);
  const states = {};
  for (const band of bands) {
    await emu.loadState(s0);
    const hp = BANDS[band];
    let turned = null;
    for (let f = 0; f < 1500; f += 5) {
      const { bs } = await bodies(emu);
      await pinHp(emu, bs, hp);
      if (bs.length >= (two ? 2 : 1) && bs.every((b) => b.state === 3)) {
        turned = f;
        break;
      }
      await toughen(emu);
      must(await emu.run(5), 'to phase 2');
    }
    if (turned === null) throw new Error(`band ${band}: not all bodies in phase 2`);
    must(await emu.run(10), 'settle p2');
    states[band] = path.join(outDir, `s2-${band}.state`);
    await emu.saveState(states[band]);
    states[`${band}TurnedAfter`] = turned;
  }
  return { s0, states, arrived: a.target && { room: a.target.room } };
}

/** Palettes 0x0A..0x0D: pointer, row byte, drawn users (sprites showing that OBJ palette), colours against the ROM row. */
async function paletteView(emu, cen, romBuf) {
  const ptr = await emu.readBytes(0x020003e0, 16);
  const row = await emu.readBytes(0x020003f0, 4);
  const buf = await emu.readBytes(0x02011ddc + 0x0a * 32, 4 * 32);
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = ptr.readUInt32LE(i * 4);
    const users = {};
    for (const e of cen) {
      if (e.f58 & 0x20) continue;
      if (((e.f5a >> 3) & 15) !== 0x0a + i) continue;
      const n = UPDATE_NAMES[e.update] ?? hex(e.update);
      users[n] = (users[n] ?? 0) + 1;
    }
    let colours = null;
    if (p >= 0x08000000 && p < 0x08800000) {
      const o = p - 0x08000000 + 4 + row[i] * 32;
      colours = buf.subarray(i * 32, i * 32 + 32).equals(romBuf.subarray(o, o + 32)) ? 'match' : 'differ';
    }
    out.push({ entry: 0x0a + i, pal: hex(p), row: row[i], users, colours });
  }
  return out;
}

/** Lag frames per 100 frames, binned by floor flames alive at the window's end. */
function lagByFlames(rows) {
  const bins = {};
  for (const [dt, lag, fl] of rows) {
    const k = fl < 10 ? '0-9' : fl < 20 ? '10-19' : fl < 30 ? '20-29' : fl < 40 ? '30-39' : fl < 50 ? '40-49' : '50+';
    bins[k] ??= { frames: 0, lag: 0, windows: 0 };
    bins[k].frames += dt;
    bins[k].lag += lag;
    bins[k].windows++;
  }
  for (const b of Object.values(bins)) b.per100 = Math.round((b.lag / b.frames) * 1000) / 10;
  return bins;
}

async function run(emu, ctx, spec, { frames, shots }) {
  const [mode, band, protoSpec = ''] = spec.split(':');
  const proto = { fallback: false, flaresParticles: false, allParticles: false, retire: false, reserve: 24 };
  for (const p of protoSpec.split('+').filter(Boolean)) {
    if (/^fb\d+$/.test(p)) {
      proto.fallback = true;
      proto.reserve = Number(p.slice(2));
    } else if (p === 'flaresP') proto.flaresParticles = true;
    else if (p === 'allP') proto.allParticles = true;
    else if (p === 'retire') proto.retire = true;
    else if (p === 'stag') proto.stagger = true;
    else if (p === 'nocount') proto.nocount = true;
    else if (p === 'noEmb') proto.noEmbers = true;
    else if (p === 'halfEmb') proto.halfEmbers = true;
    else if (p === 'cullEmb') proto.cullEmbers = true;
    else if (p === 'flameHalf') proto.flameHalfEmbers = true;
    else if (/^cap\d+$/.test(p)) proto.emberCap = Number(p.slice(3));
    else throw new Error(`unknown proto ${p}`);
  }
  const hp = BANDS[band];
  await emu.loadState(ctx.states[band]);
  await emu.clearFail();
  await toughen(emu);
  await setFlags(emu, { ...proto, count: !proto.nocount });
  if (proto.stagger) {
    // the two turned to phase 2 together: the copy's beam cycle is shifted by half a cycle (his phase-2 countdown +0x0D)
    const { bs } = await bodies(emu);
    const c = bs.find((b) => roleOf(b) === 'copy');
    if (c && c.state === 3) {
      const half = hp > 999 ? 64 : 40;
      const t = await emu.read(c.addr + 0x0d, 8);
      await emu.write(c.addr + 0x0d, 8, Math.min(255, t + half));
      proto.staggered = { sub: c.sub, timerBefore: t, added: half };
    }
  }
  await resetCounters(emu);
  const label = spec.replace(/[:+]/g, '_');
  const shotFiles = [];
  const shot = async (what) => {
    const f = path.join(shots, `${ctx.name}-${label}-${String(shotFiles.length).padStart(2, '0')}-${what}.png`);
    await emu.screenshot(f);
    shotFiles.push(f);
  };
  const fc0 = await emu.read(0x02000000, 32);
  const t0 = await emu.read(TICKS, 32);
  const peak = { room: 0, particles: 0, affine: 0, oamOn: 0, oamUsed: 0, vram: 0, beamsAlive: 0 };
  const minFree = { room: 46, particles: 135 };
  const fnMax = {};
  const fnSum = {};
  const hitFns = {};
  const perBody = {};
  let samples = 0;
  let roomFullSamples = 0;
  let twoBeamSamples = 0;
  let beamSamples = 0;
  let twoBeamShots = 0;
  let fullShot = false;
  let palSamples = 0;
  const palBad = [];
  const palUsers = { 0x0a: {}, 0x0b: {}, 0x0c: {}, 0x0d: {} };
  const palRows = { 0x0a: new Set(), 0x0b: new Set(), 0x0c: new Set(), 0x0d: new Set() };
  let retired = 0;
  let swings = 0;
  let n = 0;
  let lastCen = -100;
  const win = { at: null, fc: 0, rows: [] };
  let lastRes = -100;
  let k = 0;
  const step = mode === 'moving' ? 2 : 3;
  while (n < frames) {
    const { cen, bs } = await bodies(emu);
    await pinHp(emu, bs, hp);
    if (proto.retire) {
      for (const e of cen) {
        const owner = bs.find((b) => b.addr === e.w18);
        if (!owner || owner.state !== 3) continue;
        if (e.update === B.hand && e.state === 9) {
          await emu.write(e.addr + 0x0a, 8, 10);
          retired++;
        }
      }
      for (const e of cen) {
        if (e.update !== B.arm || e.state < 1 || e.state > 2) continue;
        const owner = bs.find((b) => b.addr === e.w18);
        if (!owner || owner.state !== 3) continue;
        const handAddr = await emu.read(e.addr + 0x14, 32); // an arm names its hand at +0x14
        const h = cen.find((x) => x.addr === handAddr);
        if (!h || h.update !== B.hand || h.state >= 9) {
          await emu.write(e.addr + 0x0a, 8, 3);
          retired++;
        }
      }
    }
    if (n - lastCen >= 15) {
      // lag in this window against what was alive at its end (regression: what costs CPU)
      const fcNow = await emu.read(0x02000000, 32);
      if (win.at !== null) {
        const dt = n - win.at;
        const dg = fcNow - win.fc;
        const fl = cen.filter((e) => e.update === B.flame).length;
        const parts = cen.filter((e) => e.slot > 0x48).length;
        win.rows.push([dt, dt - dg, fl, cen.filter((e) => e.update === B.beam).length, parts, cen.filter((e) => e.slot <= 0x48).length]);
      }
      win.at = n;
      win.fc = fcNow;
      lastCen = n;
      samples++;
      const room = cen.filter((e) => e.slot <= 0x48);
      const part = cen.filter((e) => e.slot > 0x48);
      peak.room = Math.max(peak.room, room.length);
      peak.particles = Math.max(peak.particles, part.length);
      minFree.room = Math.min(minFree.room, 46 - room.length);
      minFree.particles = Math.min(minFree.particles, 135 - part.length);
      if (room.length >= 46) roomFullSamples++;
      const counts = {};
      for (const e of cen) {
        const key = `${e.slot <= 0x48 ? 'room' : 'part'}:${UPDATE_NAMES[e.update] ?? hex(e.update)}`;
        counts[key] = (counts[key] ?? 0) + 1;
        if (e.hit72 & 1) hitFns[key] = (hitFns[key] ?? 0) + 1;
      }
      for (const [key, v] of Object.entries(counts)) {
        fnMax[key] = Math.max(fnMax[key] ?? 0, v);
        fnSum[key] = (fnSum[key] ?? 0) + v;
      }
      const beams = cen.filter((e) => e.update === B.beam);
      peak.beamsAlive = Math.max(peak.beamsAlive, beams.length);
      if (beams.length) beamSamples++;
      if (beams.length >= 2) {
        twoBeamSamples++;
        if (twoBeamShots < 3 && n > 60) {
          twoBeamShots++;
          await shot('two-beams');
        }
      }
      if (room.length >= 46 && !fullShot) {
        fullShot = true;
        await shot('room-full');
      }
      for (const b of bs) {
        const r = roleOf(b);
        perBody[r] ??= { flamesPeak: 0, attacksPeak: 0, flaresPeak: 0 };
        const fl = cen.filter((e) => e.update === B.flame && e.w18 === b.addr).length;
        const at = cen.filter((e) => (e.update === B.flame || e.update === B.beam) && e.w18 === b.addr).length;
        perBody[r].flamesPeak = Math.max(perBody[r].flamesPeak, fl);
        perBody[r].attacksPeak = Math.max(perBody[r].attacksPeak, at);
        perBody[r].flaresPeak = Math.max(perBody[r].flaresPeak, cen.filter((e) => e.update === B.flare && e.w18 === b.addr).length);
      }
    }
    if (n - lastRes >= 30) {
      lastRes = n;
      const res = await resources(emu);
      peak.affine = Math.max(peak.affine, res.affineUsed);
      peak.vram = Math.max(peak.vram, res.vramSlotsUsed);
      const oamBytes = await emu.readBytes(0x07000000, 1024);
      peak.oamOn = Math.max(peak.oamOn, oamUse(oamBytes).onScreen);
      peak.oamUsed = Math.max(peak.oamUsed, oamUsed(oamBytes));
      const pv = await paletteView(emu, cen, ctx.romBuf);
      palSamples++;
      for (const p of pv) {
        palRows[p.entry].add(`${p.pal}/${p.row}`);
        for (const [u, c] of Object.entries(p.users)) palUsers[p.entry][u] = Math.max(palUsers[p.entry][u] ?? 0, c);
        if (Object.keys(p.users).length && p.colours === 'differ') palBad.push({ n, entry: hex(p.entry, 2), row: p.row, users: p.users });
      }
    }
    if (Math.floor(n / 600) > k) {
      k = Math.floor(n / 600);
      await shot(`t${n}`);
    }
    // input
    let keys = 'none';
    const st = emu.lastStatus?.aos;
    if (st && st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (st && !inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else if (mode === 'moving' && st) {
      const live = bs.filter((b) => b.state !== 4);
      const t = live.sort((a, b) => Math.abs(a.x - st.player.x) - Math.abs(b.x - st.player.x))[0];
      if (t) {
        const dx = t.x - st.player.x;
        const kk = [];
        if (Math.abs(dx) > 28) kk.push(dx > 0 ? 'RIGHT' : 'LEFT');
        else if (n % 28 < 2) kk.push(dx >= 0 ? 'RIGHT' : 'LEFT');
        if (Math.abs(dx) <= 56 && n % 14 < 3) {
          kk.push('B');
          if (n % 14 === 0) swings++;
        }
        if (n % 90 >= 60 && n % 90 < 72) kk.push('A');
        keys = kk.length ? kk.join('+') : 'none';
      }
    }
    await emu.keys(keys);
    if (n % 60 === 0) await toughen(emu);
    const r = must(await emu.run(step), 'run');
    n += r.ran ?? step;
  }
  await emu.keys('none');
  const fc1 = await emu.read(0x02000000, 32);
  const t1 = await emu.read(TICKS, 32);
  const cnt = await readCounters(emu);
  const { bs } = await bodies(emu);
  const role = (addr) => {
    const b = bs.find((x) => x.addr === addr);
    return b ? roleOf(b) : addr ? hex(addr) : '-';
  };
  // per body and site
  const sites = {};
  for (const r of cnt.rows) {
    const site = r.name ?? `${hex(r.caller)} [${r.first}..${r.last}]`;
    const who = r.body ? role(r.body) : 'all';
    const key = `${site} | ${who}`;
    sites[key] ??= { attempts: 0, fails: 0, viaParticle: 0 };
    sites[key].attempts += r.attempts;
    sites[key].fails += r.fails;
    sites[key].viaParticle += r.viaParticle;
  }
  const perBodySites = {};
  for (const r of cnt.rows.filter((x) => CALLERS[x.caller] && x.body)) {
    const who = role(r.body);
    const s = CALLERS[r.caller].split(' ')[0];
    perBodySites[who] ??= {};
    perBodySites[who][s] ??= { attempts: 0, fails: 0, viaParticle: 0 };
    perBodySites[who][s].attempts += r.attempts;
    perBodySites[who][s].fails += r.fails;
    perBodySites[who][s].viaParticle += r.viaParticle;
  }
  const dbt = ctx.two ? [...(await emu.readBytes(0x0203f380, 0x30))] : null;
  const report = await emu.report();
  const avg = Object.fromEntries(Object.entries(fnSum).map(([kk, v]) => [kk, Math.round((v / samples) * 10) / 10]));
  return {
    spec, mode, band, hp, proto, frames: n, swings,
    gameFrames: fc1 - fc0, lagFrames: n - (fc1 - fc0), entityTicks: t1 - t0,
    perBodySites, sites, affine: cnt.affine, particleGiven: cnt.particleGiven, reserveRefused: cnt.reserveRefused, tableOverflow: cnt.overflow,
    peak, minFree, roomFullSamples, samples, beamSamples, twoBeamSamples, perBody,
    census: { max: fnMax, avg, withHitbox: hitFns },
    palettes: { samples: palSamples, rowsSeen: Object.fromEntries(Object.entries(palRows).map(([e, s]) => [hex(+e, 2), [...s]])), drawnUsersMax: Object.fromEntries(Object.entries(palUsers).map(([e, u]) => [hex(+e, 2), u])), colourMismatch: palBad.slice(0, 8), colourMismatchSamples: palBad.length },
    retired,
    embersLeftOut: cnt.embersLeftOut,
    embersFarOff: cnt.embersFarOff,
    lagByFlames: lagByFlames(win.rows),
    windows: win.rows,
    dbtRam: dbt && { peak: dbt[0x19], fallbacks: dbt[0x16], suppressed: dbt[0x10] | (dbt[0x11] << 8), holds: dbt[0x12] | (dbt[0x13] << 8), beamsO: dbt[0x28] | (dbt[0x29] << 8), beamsC: dbt[0x2a] | (dbt[0x2b] << 8) },
    watchdog: report.fail ?? null,
    shots: shotFiles,
  };
}

export async function spike(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, '.gba');
  const outDir = safeOutDir(path.join(opts.out, name));
  const shots = safeOutDir(opts.shots ?? path.join(outDir, 'shots'));
  const two = !/^gym-/.test(name);
  const bands = String(opts.bands ?? 'hi,lo').split(',');
  const runs = String(opts.runs ?? 'still:hi,moving:hi,still:lo,moving:lo').split(',');
  const frames = Number(opts.frames ?? 3600);
  const emu = await AosEmu.start({ rom, outDir });
  const rep = { rom, name, two, runs: [] };
  const ctx = { name, two, romBuf: fs.readFileSync(rom) };
  try {
    const su = await setup(emu, rom, outDir, bands, two);
    Object.assign(ctx, su);
    rep.setup = { arrived: su.arrived, turned: Object.fromEntries(bands.map((b) => [b, su.states[`${b}TurnedAfter`]])) };
    for (const spec of runs) {
      const t = Date.now();
      const r = await run(emu, ctx, spec, { frames, shots });
      r.seconds = Math.round((Date.now() - t) / 1000);
      rep.runs.push(r);
      const bodySum = Object.fromEntries(Object.entries(r.perBodySites).map(([w, s]) => [w, Object.fromEntries(Object.entries(s).map(([k, v]) => [k, `${v.attempts - v.fails}/${v.attempts}${v.viaParticle ? ` p${v.viaParticle}` : ''}`]))]));
      console.log(JSON.stringify({ rom: name, spec, s: r.seconds, lag: r.lagFrames, ticks: r.entityTicks, peak: r.peak, minFree: r.minFree, full: r.roomFullSamples, two: r.twoBeamSamples, bodies: bodySum, affine: r.affine, pg: r.particleGiven, rr: r.reserveRefused, eo: r.embersLeftOut, far: r.embersFarOff, lagBins: Object.fromEntries(Object.entries(r.lagByFlames).map(([k, v]) => [k, `${v.per100}%/${v.windows}`])), wd: r.watchdog }));
      if (r.shots.length) r.montage = montage(path.join(shots, `${name}-${spec.replace(/[:+]/g, '_')}-montage.png`), r.shots.slice(0, 12), 4);
    }
  } catch (e) {
    rep.error = e.stack || e.message;
    console.error(rep.error);
  } finally {
    rep.emulator = await emu.close();
    if (!opts['keep-states']) for (const f of fs.readdirSync(outDir)) if (/\.(state|raw)$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  }
  fs.writeFileSync(path.join(outDir, `${name}-dbt2.json`), JSON.stringify(rep, null, 1));
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  spike(a).then(
    (r) => {
      process.exitCode = r.error ? 1 : 0;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
