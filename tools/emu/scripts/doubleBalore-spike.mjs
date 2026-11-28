#!/usr/bin/env node
// tools/emu/scripts/doubleBalore-spike.mjs - Double Balore feasibility spike (research only, nothing in src/ uses it;
// findings in docs/re/diamond/double-balore.md). Window-free emulator, RAM reads/writes and the EWRAM call stub of
// doubleBalore-spike-lib.mjs, on the ROMs of doubleBalore-spike-roms.mjs.
//
//   node tools/emu/scripts/doubleBalore-spike.mjs --rom <dbs-*.gba> --out <dir> --shots <dir> --exp <name>[,<name>...]
//        [--x N[,N...]] [--y N] [--dx N] [--hp N] [--tag text]
//
// setup (automatic, cached as <out>/<rom>-fight.state): new game, god mode, gym to Balore, through his door, walk in
// until his cutscene takes over, wait until the real body (BaloreUpdate) idles in state 2 with input free.
// Every experiment starts from that state and samples the pools every 30 frames. "share" = the palette workaround a
// mod needs (see spawnCopy): without it the copy's first hand crashes the game.
//   baseline   one Balore, 600 frames, then phase 2 (HP 1900) 900 frames
//   naive      a plain var A 0 copy (Load_Entity, like ds_spawn) on his spot: records the crash and its cause
//   same       share; the copy on the original's spot (256,128)
//   offset     share; copies at --x (default 160,352) / --y, one run each; hands left where the game puts them
//   hands      share; a copy at --x (default 160) with its hands re-anchored --dx (default 96) left / right of it
//   phase2     share; a copy at --x, both below 2000 HP: two sets of eye beams
//   killCopy   (gate ROM) share; copy at --x; the copy dies first (palettes restored after), then the original
//   killOrig   (gate ROM) share; the original dies first, then the copy
//   nogate     (no-gate ROM) share; the copy dies first: vanilla rewards per kill
//   sequel     (gate ROM) "second round": the original dies; after his fades, before his reward point, a fresh var A 0
//              Balore with --hp (default 2000) appears on his spot, runs its own entry and is killed; --p2first: round 1
//              is killed in phase 2 (hidden hands left behind); --end (any ROM, no gate needed): round 1 is deleted when
//              it enters its reward substate instead of the gate holding its orb and soul
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, readMeta, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';
import {
  BALORE, GAME_FN, RAM, baloreCensus, callGame, gateCounters, installStub, resources, spawnBalore,
} from './doubleBalore-spike-lib.mjs';

const ORB = 0x080d6b0d; // reward entities (particle slots), as doubleHeadhunter-smoke.mjs
const SOUL = 0x080446d5;
const SONG = 0x02000090;
const PLAYER_UPDATE = 0x020004e4;
const COPY_UID = 0x3e;

async function approach(emu, dir, maxFrames = 900) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0; // core boss context: input forced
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

async function setup(emu, rom, statePath) {
  const meta = readMeta(rom);
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
  const dir = await enterBossRoom(emu, a.target);
  const walked = await approach(emu, dir);
  const w = await waitUntil(emu, async (ents, st) => (await baloreCensus(emu)).bodies.some((b) => b.state === 2) && st.inputLock === 0, { dir, maxFrames: 4000, nudge: false });
  if (!w.ok) throw new Error('Balore: the real body never reached state 2');
  await toughen(emu);
  await emu.saveState(statePath);
  return { walked, waited: w.frames };
}

const palText = (r) => r.palettes.map((p) => `${p.obj.toString(16)}:${p.pal.slice(-6)}/${p.row}`).join(' ');

function summarize(c, r, frame) {
  return {
    frame,
    bodies: c.bodies.map((b) => ({ uid: b.uid, x: b.x, y: b.y, state: b.state, sub: b.sub, hp: b.hp, cmd: b.cmd18, pal: b.pal2c, gfx: b.gfx17, f58: hex(b.f58, 2) })),
    parts: c.byBody,
    orphans: c.orphans,
    hands: c.entities.filter((e) => e.role === 'handCtl').map((h) => ({ body: hex(h.w18), state: h.state, x: h.x, y: h.y, roomX: h.roomX24, roomY: h.roomY26, pal: h.pal2c, hflip: (h.f58 & 0x40) !== 0, aff: h.f58 & 0x1f })),
    roomSlots: c.roomUsed,
    particles: c.particlesUsed,
    ...r,
    palettes: palText(r),
  };
}

/** Runs `frames` frames, sampling every `step`; screenshot every `shotEvery` (0 = none); optional per-step hook. */
async function observe(emu, ctx, label, frames, { step = 30, shotEvery = 150, onStep = null } = {}) {
  const samples = [];
  const max = { oamOn: 0, affineUsed: 0, roomSlots: 0, particles: 0, vramSlotsUsed: 0, lagFrames: 0 };
  let lag = 0;
  for (let n = 0; n <= frames; n += step) {
    if (n) {
      const fc0 = await emu.read(0x02000000, 32);
      must(await emu.run(step), label);
      lag += step - ((await emu.read(0x02000000, 32)) - fc0); // game frames that did not complete in a video frame
    }
    if (onStep) await onStep(n);
    const s = { ...summarize(await baloreCensus(emu), await resources(emu), n), lagFrames: lag };
    for (const k of Object.keys(max)) max[k] = Math.max(max[k], s[k]);
    samples.push(s);
    if (shotEvery && n % shotEvery === 0 && n) await ctx.shot(`${label}-${String(n).padStart(4, '0')}`);
  }
  return { samples, max };
}

// ------------------------------------------------------------------------------------------------ palettes
/** The original Balore's palette entries: body (row 0 when idle) and the left / right hand (row 8; 14 in phase 2). */
async function palEntries(emu, bodyAddr) {
  const c = await baloreCensus(emu);
  const body = c.bodies.find((b) => b.addr === bodyAddr);
  const hands = c.entities.filter((e) => e.role === 'handCtl' && e.w18 === bodyAddr);
  const left = hands.find((h) => h.f58 & 0x40);
  const right = hands.find((h) => !(h.f58 & 0x40));
  return { body: body?.pal2c ?? null, left: left?.pal2c ?? null, right: right?.pal2c ?? null };
}
const rowAddr = (objPal) => RAM.palRow + (objPal - 0xa);
async function setRow(emu, objPal, row) {
  await emu.write(rowAddr(objPal), 8, row);
}
/** Sets an entry's row and reloads its 16 colours (FUN_0803C7B4(pal, row, 1, objPal), as Balore's fades do). */
async function reloadRow(emu, objPal, row) {
  const ptr = await emu.read(RAM.palPtr + (objPal - 0xa) * 4, 32);
  await setRow(emu, objPal, row);
  return callGame(emu, GAME_FN.paletteRow, [ptr, row, 1, objPal]);
}

/**
 * Spawns a copy. share = the workaround: LoadPalette(pal, row) matches pointer AND row, Balore's fades rewrite the row,
 * and every one of his palette users indexes the row table with its palette - 10 without checking LoadPalette's -1.
 * So the copy must find the rows it asks for: its body asks (0x0820B92C, 7) at create (the original's body entry is
 * set to row 7 just before), each hand asks (0x0820B92C, 15) on its first update (the original's same-side hand entry
 * is set to row 15 on the frame the copy's body creates that hand: its state 1 timer 56 = left, 24 = right). The
 * copy's own fade-ins (rows 7 -> 0, 15 -> 8) then run on the shared entries. Returns the spawn report.
 */
async function spawnCopy(emu, ctx, { x, y = BALORE.roomY, uid = COPY_UID, hp = null, share = true, handDx = null, label = 'spawn' }) {
  const orig = (await baloreCensus(emu)).bodies[0];
  const ent = await palEntries(emu, orig.addr);
  const before = summarize(await baloreCensus(emu), await resources(emu), 0);
  if (share) await setRow(emu, ent.body, 7);
  const s = await spawnBalore(emu, { x, y, uid });
  if (!s.body) return { loadEntity: s.loadEntity, body: null, before };
  if (hp != null) await emu.write(s.body.addr + 0x34, 16, hp);
  const entry = { handsArmed: [], copyHands: [], frames: 0 };
  for (let f = 0; f < 240; f++) {
    const b = (await baloreCensus(emu)).bodies.find((q) => q.addr === s.body.addr);
    if (!b || b.state >= 2) break;
    if (share && b.state === 1 && b.sub === 1 && (b.timer === 56 || b.timer === 24)) {
      const e = b.timer === 56 ? ent.left : ent.right;
      await setRow(emu, e, 15);
      entry.handsArmed.push({ timer: b.timer, entry: e });
    }
    must(await emu.run(1), 'copy entry');
    entry.frames++;
    if (handDx != null) await anchorHands(emu, s.body.addr, x, handDx);
    if (f === 30) await ctx.shot(`${label}-entry`);
  }
  const c = await baloreCensus(emu);
  entry.copyHands = c.entities.filter((e) => e.role === 'handCtl' && e.w18 === s.body.addr).map((h) => ({ pal: h.pal2c, hflip: (h.f58 & 0x40) !== 0, roomX: h.roomX24 }));
  const after = summarize(c, await resources(emu), 0);
  await ctx.shot(`${label}-ready`);
  return {
    loadEntity: s.loadEntity, callFrames: s.frames, share, origEntries: ent,
    body: { addr: hex(s.body.addr), x: s.body.x, y: s.body.y, hp: s.body.hp, pal: s.body.pal2c, gfx: s.body.gfx17 },
    entry, before, after, playerUpdate: hex(await emu.read(PLAYER_UPDATE, 32)),
  };
}

/** Re-anchors a body's two hands (+0x24 room x, the origin of every hand script) dx left / right of x. */
async function anchorHands(emu, bodyAddr, x, dx) {
  let moved = 0;
  for (const h of (await baloreCensus(emu)).entities.filter((e) => e.role === 'handCtl' && e.w18 === bodyAddr)) {
    const want = h.f58 & 0x40 ? x - dx : x + dx;
    if (h.roomX24 !== want) {
      await emu.write(h.addr + 0x24, 16, want & 0xffff);
      moved++;
    }
  }
  return moved;
}

// ------------------------------------------------------------------------------------------------ kills
/**
 * A body that dies while its hands hide (hand state 9: phase 2 retracts them until the body's +0x18 command is 1) leaves
 * them behind: they wait for a command from a freed slot. Hand state 10 is their own exit (frees their heap block and
 * affine matrix, then deletes them; the arm follows). Returns how many were retired.
 */
async function retireOrphanHands(emu, deadBodies) {
  const c = await baloreCensus(emu);
  const live = new Set(c.bodies.filter((b) => !deadBodies.includes(b.addr)).map((b) => b.addr));
  let n = 0;
  const retired = new Set();
  for (const h of c.entities.filter((e) => e.role === 'handCtl' && !live.has(e.w18))) {
    await emu.write(h.addr + 0x0a, 8, 10);
    retired.add(h.addr);
    n++;
  }
  // each arm (+0x14 = its hand) leaves through its own state 3 (affine matrix freed, deleted); set together so the
  // arm cannot miss its hand's state 10 when the hand's slot is updated (and deleted) first
  for (const a of c.entities.filter((e) => e.role === 'handArm' && (!live.has(e.w18) || retired.has(e.w18)))) await emu.write(a.addr + 0x0a, 8, 3);
  return n;
}
/**
 * Kills one body: HP 1 while the bot hits it (the killing blow runs the vanilla on-damaged callback 0x080B6AE9:
 * state 4, +0x1E bit 1, current boss 0); then follows the death until the body is gone (+120 frames), counting orb and
 * soul entities and tracing the palette rows. `onDeathFrame(body, f)` may act during the death.
 */
async function killBody(emu, ctx, addr, label, { maxFrames = 3600, onDeathFrame = null } = {}) {
  const seen = { orb: new Set(), soul: new Set() };
  const scan = async () => {
    const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
    for (let i = 0; i < 135; i++) {
      const u = buf.readUInt32LE(i * 0x84);
      if (u === ORB) seen.orb.add(i);
      if (u === SOUL) seen.soul.add(i);
    }
  };
  const song0 = await emu.read(SONG, 16);
  let killedAt = null;
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr) ?? null,
    done: async (es, st, n) => {
      const b = (await baloreCensus(emu)).bodies.find((x) => x.addr === addr);
      if (!b) return true;
      if (b.state === BALORE.dying) {
        killedAt = n;
        return true;
      }
      if (b.hp > 1) await emu.write(addr + 0x34, 16, 1);
      return false;
    },
    maxFrames,
  });
  await ctx.shot(`${label}-hit`);
  let goneAfter = null;
  const trace = [];
  const states = [];
  for (let f = 0; f < 2000; f++) {
    must(await emu.run(1), 'death');
    if (f % 4 === 0) await scan();
    const c = await baloreCensus(emu);
    const b = c.bodies.find((x) => x.addr === addr);
    const st = b ? `${b.state}/${b.sub}` : 'gone';
    if (states[states.length - 1]?.st !== st) states.push({ f, st });
    if (onDeathFrame) await onDeathFrame(b, f);
    if (f % 20 === 0) {
      const res = await resources(emu);
      trace.push({ f, st, palettes: palText(res), bossFlags: hex(res.bossFlags, 4), fight: res.fightBit, bodies: c.bodies.length, hands: c.entities.filter((e) => e.role === 'handCtl').length });
    }
    if (f === 60 || f === 200) await ctx.shot(`${label}-dying-${f}`);
    if (!b && goneAfter === null) goneAfter = f;
    if (goneAfter !== null && f - goneAfter >= 120) break;
  }
  await scan();
  await ctx.shot(`${label}-after`);
  const res = await resources(emu);
  const cA = await baloreCensus(emu);
  const live = new Set(cA.bodies.map((q) => q.addr));
  const orphanHands = cA.entities.filter((e) => e.role === 'handCtl' && !live.has(e.w18)).map((h) => ({ state: h.state, hidden: (h.f58 & 0x20) !== 0, aff: h.f58 & 0x1f }));
  return {
    botFrames: r.frames, killedAt, goneAfter, states, orbs: seen.orb.size, souls: seen.soul.size, orphanHands, affineAfter: res.affineUsed,
    bossFlagBit: (res.bossFlags >> BALORE.flagBit) & 1, fightBit: res.fightBit, song: { before: hex(song0, 4), after: hex(await emu.read(SONG, 16), 4) },
    palettes: palText(res), vram: res.vramSlots.join(','), trace,
  };
}

async function killOrder(emu, ctx, o, order) {
  const x = Number(String(o.x ?? 160).split(',')[0]);
  const orig0 = (await baloreCensus(emu)).bodies[0];
  const sp = await spawnCopy(emu, ctx, { x, share: true, handDx: o.dx != null ? Number(o.dx) : null });
  must(await emu.run(60), 'copy up');
  const c = await baloreCensus(emu);
  const copy = c.bodies.find((b) => b.uid === COPY_UID);
  const orig = c.bodies.find((b) => b.addr === orig0.addr);
  const g0 = await gateCounters(emu);
  const first = order === 'copyFirst' ? copy : orig;
  const second = order === 'copyFirst' ? orig : copy;
  const survivorEntries = await palEntries(emu, second.addr);
  const rows0 = (await resources(emu)).palettes;
  const a = await killBody(emu, ctx, first.addr, `${order}-1`);
  // without the gate the first kill drops the soul: its message box freezes every entity until A
  for (let i = 0; i < 12 && a.souls; i++) {
    const t0 = await emu.read(0x0203f01c, 32);
    must(await emu.run(10), 'soul box');
    if ((await emu.read(0x0203f01c, 32)) !== t0) break;
    must(await emu.press('A', 2, 20), 'soul box: A');
  }
  const g1 = await gateCounters(emu);
  const res1 = await resources(emu);
  await ctx.shot(`${order}-survivor-faded`);
  const orphanRetire = { affineBefore: res1.affineUsed, retired: await retireOrphanHands(emu, [first.addr]) };
  must(await emu.run(4), 'orphans');
  orphanRetire.affineAfter = (await resources(emu)).affineUsed;
  orphanRetire.handsLeft = (await baloreCensus(emu)).entities.filter((e) => e.role === 'handCtl' || e.role === 'handArm').map((h) => `${h.role}:${hex(h.w18).slice(-4)}:${h.state}`);
  // the dead body's fades ran on the shared entries: restore the survivor's rows (a mod would do this in its hook)
  const restored = [];
  for (const e of [survivorEntries.body, survivorEntries.left, survivorEntries.right]) {
    if (e == null) continue;
    const want = rows0.find((p) => p.obj === e)?.row;
    const now = res1.palettes.find((p) => p.obj === e)?.row;
    if (want != null && want !== now) {
      await reloadRow(emu, e, want);
      restored.push({ entry: e, from: now, to: want });
    }
  }
  await ctx.shot(`${order}-survivor-restored`);
  const watch = await observe(emu, ctx, `${order}-survivor`, 300, { shotEvery: 300 });
  let b = null;
  if ((await baloreCensus(emu)).bodies.some((q) => q.addr === second.addr)) b = await killBody(emu, ctx, second.addr, `${order}-2`);
  const g2 = await gateCounters(emu);
  return {
    spawn: sp, first: a, orphanRetire, gateAfterFirst: { held: g1.held - g0.held, passed: g1.passed - g0.passed }, rowsBefore: palText({ palettes: rows0 }),
    rowsAfterFirst: palText(res1), restored, survivor: watch, second: b, gateAfterSecond: { held: g2.held - g0.held, passed: g2.passed - g0.passed },
  };
}

// ------------------------------------------------------------------------------------------------ experiments
const EXPERIMENTS = {
  async baseline(emu, ctx) {
    await ctx.shot('start');
    const a = await observe(emu, ctx, 'p1', 600);
    const body = (await baloreCensus(emu)).bodies[0];
    await emu.write(body.addr + 0x34, 16, 1900);
    const b = await observe(emu, ctx, 'p2', 900);
    return { phase1: a, phase2: b };
  },
  async naive(emu, ctx) {
    // a plain second Balore, as ds_spawn would make it: record what happens frame by frame (failure expected)
    await emu.config('stop-on-fail', 0);
    const res0 = await resources(emu);
    const s = await spawnBalore(emu, { x: BALORE.roomX, y: BALORE.roomY, uid: COPY_UID });
    const frames = [];
    for (let f = 0; f < 30; f++) {
      const rep = await emu.run(1);
      const c = await baloreCensus(emu);
      const r = await resources(emu);
      frames.push({
        f, playerUpdate: hex(await emu.read(PLAYER_UPDATE, 32)), frameCounter: await emu.read(0x02000000, 32), palettes: palText(r),
        copyHands: c.entities.filter((e) => e.role === 'handCtl' && e.uid === 0).filter((h) => s.body && h.w18 === s.body.addr).map((h) => h.pal2c),
        fail: rep.fail ?? null,
      });
      if (f === 8) await ctx.shot('before-hand');
      if (rep.fail) break;
    }
    await ctx.shot('after');
    return { palettesBefore: palText(res0), copy: s.body && { pal: s.body.pal2c, gfx: s.body.gfx17 }, frames };
  },
  async same(emu, ctx) {
    const sp = await spawnCopy(emu, ctx, { x: BALORE.roomX });
    return { spawn: sp, run: await observe(emu, ctx, 'run', 900) };
  },
  async offset(emu, ctx, o) {
    const xs = String(o.x ?? '160,352').split(',').map(Number);
    const out = [];
    for (const x of xs) {
      await emu.loadState(ctx.state);
      await installStub(emu);
      await toughen(emu);
      const sp = await spawnCopy(emu, ctx, { x, y: Number(o.y ?? BALORE.roomY), label: `x${x}` });
      out.push({ x, spawn: sp, run: await observe(emu, ctx, `x${x}`, 600, { shotEvery: 300 }) });
    }
    return out;
  },
  async hands(emu, ctx, o) {
    const x = Number(String(o.x ?? 160).split(',')[0]);
    const dx = Number(o.dx ?? 96);
    const sp = await spawnCopy(emu, ctx, { x, handDx: dx });
    let moved = 0;
    const run = await observe(emu, ctx, `x${x}-dx${dx}`, 900, {
      onStep: async () => {
        const copy = (await baloreCensus(emu)).bodies.find((b) => b.uid === COPY_UID);
        if (copy) moved += await anchorHands(emu, copy.addr, x, dx);
      },
    });
    return { spawn: sp, moved, run };
  },
  async phase2(emu, ctx, o) {
    const x = Number(String(o.x ?? 160).split(',')[0]);
    const sp = await spawnCopy(emu, ctx, { x, handDx: o.dx != null ? Number(o.dx) : null });
    for (const b of (await baloreCensus(emu)).bodies) await emu.write(b.addr + 0x34, 16, 1900);
    return { spawn: sp, run: await observe(emu, ctx, `x${x}`, 1500, { shotEvery: 300 }) };
  },
  async hflip(emu, ctx) {
    // mirror probe: the face is two sprites, the body (left half) and part 2 (the right half, h-flipped by its create);
    // the pupil (part 1) is placed by angle towards Soma. Swap the flips of body and part 2 for 60 frames.
    const c = await baloreCensus(emu);
    const body = c.bodies[0];
    const half = c.entities.find((e) => e.role === 'mirrorHalf' && e.w18 === body.addr);
    await ctx.shot('normal');
    for (let f = 0; f < 60; f++) {
      await emu.write(body.addr + 0x58, 8, (await emu.read(body.addr + 0x58, 8)) | 0x40);
      await emu.write(half.addr + 0x58, 8, (await emu.read(half.addr + 0x58, 8)) & ~0x40);
      must(await emu.run(1), 'hflip');
    }
    await ctx.shot('swapped');
    const forced = { bodyF58: hex(await emu.read(body.addr + 0x58, 8), 2), halfF58: hex(await emu.read(half.addr + 0x58, 8), 2) };
    must(await emu.run(240), 'hflip kept?');
    await ctx.shot('swapped-240-later');
    return { forced, after240: { bodyF58: hex(await emu.read(body.addr + 0x58, 8), 2), halfF58: hex(await emu.read(half.addr + 0x58, 8), 2) } };
  },
  killCopy: (emu, ctx, o) => killOrder(emu, ctx, o, 'copyFirst'),
  killOrig: (emu, ctx, o) => killOrder(emu, ctx, o, 'origFirst'),
  nogate: (emu, ctx, o) => killOrder(emu, ctx, o, 'copyFirst'),
  async sequel(emu, ctx, o) {
    const hp = Number(o.hp ?? 2000);
    const orig = (await baloreCensus(emu)).bodies[0];
    if (o.p2first) {
      // round 1 in phase 2 first: his hands hide (state 9) and would be left behind by his death
      await emu.write(orig.addr + 0x34, 16, 1500);
      must(await emu.run(400), 'round 1 phase 2');
    }
    const ent = await palEntries(emu, orig.addr);
    const g0 = await gateCounters(emu);
    const res0 = await resources(emu);
    let spawn = null;
    let ended = null;
    const first = await killBody(emu, ctx, orig.addr, 'round1', {
      onDeathFrame: async (b, f) => {
        // --end (no gate needed): round 1 is deleted on entering its reward substate, which is what BaloreUpdate does
        // right after SpawnSoulForBoss / Create_BossOrb; so round 1 never calls them
        if (o.end && spawn?.body && !ended && b && b.state === BALORE.dying && b.sub === BALORE.rewardSub) {
          const d = await callGame(emu, GAME_FN.deleteEntity, [orig.addr]);
          ended = { atDeathFrame: f, timer: b.timer, callFrames: d.frames };
          return;
        }
        // after his fades (body row 7, hands gone) and before his reward point (substate 6 ends): the second round.
        // The rows a fresh Balore asks for are exactly where the death fades left them; they are forced anyway.
        if (spawn || !b || b.state !== BALORE.dying || b.sub < 5) return;
        const r = await resources(emu);
        const rows = palText(r);
        await setRow(emu, ent.body, 7);
        if (ent.left != null) await setRow(emu, ent.left, 15);
        if (ent.right != null) await setRow(emu, ent.right, 15);
        const orphans = await retireOrphanHands(emu, [orig.addr]);
        const s = await spawnBalore(emu, { x: BALORE.roomX, y: BALORE.roomY, uid: 0x3d });
        if (s.body) await emu.write(s.body.addr + 0x34, 16, hp);
        spawn = { atDeathFrame: f, round1: `${b.state}/${b.sub}`, rowsBefore: rows, orphansRetired: orphans, loadEntity: s.loadEntity, body: s.body && { addr: hex(s.body.addr), pal: s.body.pal2c, gfx: s.body.gfx17, hp } };
        await ctx.shot('round2-spawned');
      },
    });
    const g1 = await gateCounters(emu);
    const r2 = (await baloreCensus(emu)).bodies.find((b) => b.uid === 0x3d);
    // its own entry: the second hand needs the other hand entry at row 15 again when it is created (timer 24)
    const entry = { frames: 0, handsArmed: [] };
    for (let f = 0; f < 240 && r2; f++) {
      const b = (await baloreCensus(emu)).bodies.find((q) => q.addr === r2.addr);
      if (!b || b.state >= 2) break;
      if (b.state === 1 && b.sub === 1 && (b.timer === 56 || b.timer === 24)) {
        const e = b.timer === 56 ? ent.left : ent.right;
        entry.handsArmed.push({ timer: b.timer, entry: e, row: (await resources(emu)).palettes.find((p) => p.obj === e)?.row });
      }
      must(await emu.run(1), 'round 2 entry');
      entry.frames++;
    }
    const c2 = await baloreCensus(emu);
    entry.hands = c2.entities.filter((e) => e.role === 'handCtl' && r2 && e.w18 === r2.addr).map((h) => ({ pal: h.pal2c, hflip: (h.f58 & 0x40) !== 0 }));
    const watch = await observe(emu, ctx, 'round2', 600, { shotEvery: 300 });
    const res1 = await resources(emu);
    const second = r2 ? await killBody(emu, ctx, r2.addr, 'round2-kill') : null;
    const g2 = await gateCounters(emu);
    return {
      palettesAtStart: palText(res0), entries: ent, first, spawn, ended, gateAfterRound1: { held: g1.held - g0.held, passed: g1.passed - g0.passed },
      round2Entry: entry, watch, afterRound2Entry: { bossFlags: hex(res1.bossFlags, 4), fight: res1.fightBit, palettes: palText(res1) }, second,
      gateAfterRound2: { held: g2.held - g0.held, passed: g2.passed - g0.passed },
    };
  },
};

export async function runSpike(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, '.gba');
  const out = safeOutDir(opts.out);
  const shots = safeOutDir(opts.shots ?? path.join(out, 'shots'));
  const exps = String(opts.exp ?? 'baseline').split(',');
  const emu = await AosEmu.start({ rom, outDir: out });
  const state = path.join(out, `${name}-fight.state`);
  const rep = { rom, experiments: {} };
  try {
    if (!fs.existsSync(state)) rep.setup = await setup(emu, rom, state);
    for (const x of exps) {
      const files = [];
      const tag = `${name}-${x}${opts.tag ? `-${opts.tag}` : ''}`;
      const ctx = {
        state,
        shot: async (label) => {
          const f = path.join(shots, `${tag}-${String(files.length).padStart(2, '0')}-${label}.png`);
          await emu.screenshot(f);
          files.push(f);
        },
      };
      await emu.loadState(state);
      await emu.clearFail();
      await emu.config('stop-on-fail', 1);
      await installStub(emu);
      await toughen(emu);
      must(await emu.run(2), 'settle');
      const t0 = Date.now();
      try {
        rep.experiments[x] = await EXPERIMENTS[x](emu, ctx, opts);
      } catch (e) {
        rep.experiments[x] = { error: e.stack || e.message };
        try {
          await ctx.shot('error');
        } catch {
          /* runner gone */
        }
      }
      rep.experiments[x].ms = Date.now() - t0;
      rep.experiments[x].shots = files.map((f) => path.basename(f));
      if (files.length) rep.experiments[x].montage = montage(path.join(shots, `${tag}-montage.png`), files.slice(0, 24), 4);
      const st = await emu.status();
      rep.experiments[x].slots = st.aos?.slots;
      rep.experiments[x].watchdog = (await emu.report()).fail ?? null;
    }
  } finally {
    rep.report = await emu.close();
  }
  rep.watchdog = { result: rep.report?.result, fail: rep.report?.fail, events: rep.report?.events?.slice(0, 6), slots: rep.report?.slots };
  delete rep.report;
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.rom || !args.out) {
    console.error('usage: doubleBalore-spike.mjs --rom <dbs-*.gba> --out <dir> [--shots <dir>] --exp <name>[,<name>...] [--x N[,N]] [--y N] [--dx N] [--hp N] [--tag t]');
    process.exitCode = 1;
  } else {
    runSpike(args).then(
      (r) => {
        const f = path.join(path.resolve(args.out), `spike-${path.basename(args.rom, '.gba')}-${String(args.exp).replace(/,/g, '+')}${args.tag ? `-${args.tag}` : ''}.json`);
        fs.writeFileSync(f, JSON.stringify(r, null, 1));
        console.log(JSON.stringify({ report: f, watchdog: r.watchdog, setup: r.setup, experiments: Object.fromEntries(Object.entries(r.experiments).map(([k, v]) => [k, { error: v.error?.split('\n')[0], ms: v.ms, montage: v.montage && path.basename(v.montage), watchdog: v.watchdog }])) }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
