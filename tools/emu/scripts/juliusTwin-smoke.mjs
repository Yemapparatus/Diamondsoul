#!/usr/bin/env node
// tools/emu/scripts/juliusTwin-smoke.mjs - emulator smoke test of "Second Julius" (DiamondSoul mod juliusTwin) in the
// window-free emulator (tools/emu). For a test-build ROM made by juliusTwin-roms.mjs (gym + juliusTwin):
//   setup     new game, god mode (gym mailbox), gym route to Julius (5:6, late loadout), dialogue advanced until the
//             fight runs: the real Julius carries the module's on-damaged wrapper (phase WAIT);
//   above     mailbox bossHp 0 = the gym's test HP (threshold + 50): nothing happens for 120 frames;
// twin mode:
//   spawn     RAM write: Julius's HP to threshold - 20 (as a hit would): exactly one second Julius (uid 0x3D, var A 0,
//             no intro state, the twin HP, the wrapper) on the far side of the screen from Soma, within 10 frames, or
//             (2026-10-22) once Julius's own Grand Cross is over when it runs (state 8; the gym's test HP is below his
//             line, so it does at the fight savestate) or is still due (his +0x14 bit 3 clear, HP below the option
//             block's Grand Cross line): never while it runs or is due; the twin HP is the one the build asked for
//             (twinHpAsBuilt, with the ROM's .json sidecar): a share of Julius's HP in this ROM's enemy table (100 %
//             by default) or the fixed HP;
//   Grand Cross (2026-10-22, julius_twin.asm header "Grand Cross"; D:\AriaShowcaseWork\research\julius-grand-cross.md
//             section 4), sampled in every phase while the twin stands: the twin's +0x14 bit 3 is set at its first
//             sample, it never enters state 8 or state 11 (stagger), no Grand Cross entity (update 0x080D2369) exists,
//             the real Julius is never in state 8 and casts at most once in the whole timeline; JTR_KILLST is never 8
//             and the removal waits fewer than 100 frames (JTR_WAITED). "No cross / real Julius not in state 8 while
//             the twin stands" only when his cast had run, ran or was due at the spawn (spawnTwin's guarded): with a
//             threshold at or above his line the twin comes first and he casts later while it stands (documented),
//             so those two are reported in <order>.gc and not counted as checks;
//   hold      3600 frames with both Juliuses fighting: Julius's HP forced to 3 at the start, the bot hits him: he is
//             held at 1 HP (never his defeat state), the twin stays, BossFlags bit 2 stays clear, no watchdog event;
//             then (main order) the bot hits the twin for up to 900 frames, its HP topped up: no stagger;
//   twin      the twin's HP to 3, the bot hits it: its HP runs out, it is removed with the death effect (gone within
//             200 frames); no EXP, no gear change (QoL reset), no music change, BossFlags clear, the fight goes on;
//   defeat    the bot hits the real Julius: his vanilla defeat (state 0xF0), dialogue advanced: BossFlags bit 2 set
//             once, the fight bit off;
//   reverse   (from the fight's savestate) the twin is killed first while Julius still has his HP, then Julius;
//   toggle    (from the fight's savestate; review finding DS-EMU-2) the twin spawns, then every other DiamondSoul hook
//             is switched off (gym mailbox toggle 0, as the chord's B does): Julius stays held at 1 HP while the twin
//             stands (no defeat, BossFlags clear, the fight goes on), the twin's HP runs out and it is removed without
//             the frame hook (its pending update), Julius is then beaten (vanilla defeat, BossFlags bit 2) with no twin
//             left in the room; hooks back on: phase done, twin removed, no new twin;
// refill mode:
//   refill    HP to threshold - 20: within 10 frames HP + the refill amount, once, no twin; then the defeat as above.
// Screenshots and montages go to --out (outside the project).
//
//   node tools/emu/scripts/juliusTwin-smoke.mjs --rom <jt-*.gba> [--out <dir>] [--json <file>] [--long 3600]
//   node tools/emu/scripts/juliusTwin-smoke.mjs --dir <dir of jt-*.gba> [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { GAME, chaseAndHit, gymTo, hex, mailbox, montage, must, parseArgs, readMeta, readOptions, roomEntities, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

export const JT = Object.freeze({
  ram: 0x0203f280,
  coreKill: 0x0203f006, // core state CORE_KILL (debug kill switch: the dispatcher calls no hook)
  id: 0x6e,
  uid: 0x3d,
  update: 0x080cfed1,
  defeatState: 0xf0,
  flagBit: 2,
  killSong: 0x25,
  phases: ['idle', 'wait', 'twin', 'done', 'refilled', 'failed'],
  status: ['none', 'fight started', 'twin spawned', 'spawn refused, retrying', 'gave up (vanilla fight)', 'twin HP ran out', 'twin removal running', 'twin removed', 'twin vanished', 'refilled'],
  /** The option block jt_opts (JT_OPT of src/engines/diamond/mods/juliusTwin.ts). */
  opts: { size: 0x20, gcLine: 0x1c },
  /** Julius's Grand Cross (docs/re/diamond/bosses.md 8): his state 8, the +0x14 bit of a cast, the cross entity. */
  crossState: 8,
  gcDone: 0x08,
  cross: 0x080d2369,
  staggerState: 11,
});

/** Julius's HP in a ROM file's enemy table (after Fuse; 6000 in the game). */
export function readJuliusMaxHp(romFile) {
  const fd = fs.openSync(romFile, 'r');
  const b = Buffer.alloc(2);
  fs.readSync(fd, b, 0, 2, 0xe9644 + JT.id * 0x24 + 0x0c);
  fs.closeSync(fd);
  return b.readUInt16LE(0);
}

/**
 * The twin HP / refill amount a build's juliusTwin parameters ask for (registry defaults since 2026-10-20: mode twin,
 * twinHp 500; twinShare: twinHpPercent 100): the engine's rule (src/engines/diamond/mods/juliusTwin.ts
 * juliusTwinOptions), restated independently.
 */
export function expectedJtAmount(params, maxHp) {
  const p = params ?? {};
  const mode = p.mode === 'refill' ? 'refill' : p.mode === 'twinShare' ? 'twinShare' : 'twin';
  if (mode === 'twinShare') return Math.max(1, Math.min(0x6fff, Math.floor((maxHp * Number(p.twinHpPercent ?? 100)) / 100)));
  return Number(p.twinHp ?? 500);
}

export function readJtOptions(romFile) {
  const { bytes: b, symbols } = readOptions(romFile, 'juliusTwin', 'jt_opts', JT.opts.size);
  return {
    maxHp: readJuliusMaxHp(romFile),
    flags: b[0], refill: (b[0] & 2) !== 0, tries: b[1], threshold: b.readUInt16LE(2), amount: b.readUInt16LE(4), y: b.readInt16LE(6),
    update: b.readUInt32LE(8), vanilla: b.readUInt32LE(12), sxLeft: b.readInt16LE(16), sxRight: b.readInt16LE(18), dieFrames: b[20],
    unsafe: b.readUInt16LE(22), dieSound: b.readUInt16LE(24), gcLine: b.readUInt16LE(JT.opts.gcLine),
    wrapper: (0x087b0000 + parseInt(symbols.jt_on_damaged, 16)) | 1,
    dying: (0x087b0000 + parseInt(symbols.jt_twin_dying, 16)) | 1,
    pending: symbols.jt_twin_pending ? (0x087b0000 + parseInt(symbols.jt_twin_pending, 16)) | 1 : -1,
    mux: (b[0] & 8) !== 0,
    draw: symbols.jt_draw ? (0x087b0000 + parseInt(symbols.jt_draw, 16)) | 1 : -1,
  };
}

export async function jtRam(emu) {
  const b = await emu.readBytes(JT.ram, 0x20);
  return {
    phase: b[0], phaseText: JT.phases[b[0]] ?? String(b[0]), status: b[1], statusText: JT.status[b[1]] ?? String(b[1]), tries: b[2],
    real: b.readUInt32LE(4), twin: b.readUInt32LE(8), twinHits: b.readUInt16LE(12), holds: b.readUInt16LE(14), frame: b.readUInt32LE(16),
    realHp: b.readInt16LE(20), twinHp: b.readInt16LE(22), dying: b[24], fights: b[25], killState: b[26], realHits: b[27], waited: b.readUInt16LE(28),
    lastDamage: b.readUInt16LE(30),
  };
}

/**
 * The Juliuses in a room-entity list: real (not uid 0x3D) and twins (uid 0x3D, Julius's update or the module's dying /
 * pending one); cross = the Grand Cross entities (update JT.cross; GetRoomEntitySlot puts them in the room slots).
 */
export function splitJuliuses(es, o) {
  const ents = es.filter((e) => e.id === JT.id && (e.update === JT.update || e.update === o.dying || e.update === o.pending));
  return { real: ents.find((e) => e.uid !== JT.uid) ?? null, twins: ents.filter((e) => e.uid === JT.uid), all: ents, cross: es.filter((e) => e.update === JT.cross).length };
}

/** The Juliuses in the room (splitJuliuses). */
export async function juliuses(emu, o) {
  return splitJuliuses(await roomEntities(emu), o);
}

/**
 * Grand Cross bookkeeping of one timeline (2026-10-22: the twin never casts it and never comes while the real Julius's
 * own cast runs). add() takes a splitJuliuses / juliuses result per sample: the real Julius's entries into state 8
 * (priorCast = he had cast before the first sample), and while a twin stands its samples in state 8 / 11, with a cross
 * entity in the room, with the real Julius in state 8, and without its +0x14 bit 3.
 */
export function gcWatch() {
  const s = { samples: 0, priorCast: null, realEntries: 0, twinSamples: 0, twinIn8: 0, twinIn11: 0, crossWithTwin: 0, twinWhileReal8: 0, twinWithoutBit: 0 };
  let last = null;
  return {
    s,
    add(j) {
      s.samples++;
      if (j.real) {
        if (s.priorCast === null) s.priorCast = (j.real.jflags & JT.gcDone) !== 0;
        else if (j.real.state === JT.crossState && last !== JT.crossState) s.realEntries++;
        last = j.real.state;
      }
      const tw = j.twins[0];
      if (!tw) return;
      s.twinSamples++;
      if (tw.state === JT.crossState) s.twinIn8++;
      if (tw.state === JT.staggerState) s.twinIn11++;
      if ((tw.jflags & JT.gcDone) === 0) s.twinWithoutBit++;
      if (j.cross) s.crossWithTwin++;
      if (j.real?.state === JT.crossState) s.twinWhileReal8++;
    },
  };
}

/**
 * Frames the harness waits for the twin after Julius's HP went below the threshold: when his own Grand Cross runs or is
 * still due it comes first (his next decision, then about 583 frames).
 */
const SPAWN_WAIT = 2000;

/**
 * Julius's HP to threshold - 20 (as a hit would), then frame by frame until the twin is there (at most SPAWN_WAIT
 * frames), feeding `w` (gcWatch). running / due: his own Grand Cross ran / was still due at the write, so the module
 * must hold the twin back until it is over. guarded: his cast had run before, ran or was due at the write, so he
 * casts no Grand Cross while the twin stands (false with a threshold at or above his line, or an unknown line: the
 * twin comes first and he casts later while it stands, as documented). somaX: Soma's screen x before the spawning
 * frame (the module's side rule).
 */
export async function spawnTwin(emu, o, w = null) {
  let j = await juliuses(emu, o);
  const before = { state: j.real.state, jflags: j.real.jflags, hp: j.real.hp };
  await emu.write(j.real.addr + 0x34, 16, o.threshold - 20);
  const running = before.state === JT.crossState;
  const due = !running && (before.jflags & JT.gcDone) === 0 && o.gcLine > 0 && o.threshold - 20 < o.gcLine;
  const guarded = running || due || (before.jflags & JT.gcDone) !== 0;
  let spawnedAfter = null;
  let realCast = false;
  let somaX = emu.lastStatus?.aos?.player?.x ?? (await emu.status()).aos.player.x;
  let atSpawn = null;
  for (let f = 1; f <= SPAWN_WAIT && spawnedAfter === null; f++) {
    const x = emu.lastStatus?.aos?.player?.x;
    must(await emu.run(1), 'spawn');
    j = await juliuses(emu, o);
    if (w) w.add(j);
    if (j.real?.state === JT.crossState) realCast = true;
    if (j.twins.length) {
      spawnedAfter = f;
      if (x !== undefined) somaX = x;
      const t = j.twins[0];
      atSpawn = { real: j.real && { state: j.real.state, jflags: j.real.jflags, hp: j.real.hp }, twin: { state: t.state, jflags: t.jflags, hp: t.hp } };
    }
  }
  return { before, running, due, guarded, spawnedAfter, realCast, somaX, atSpawn };
}

/** The spawn checks of spawnTwin's result (2026-10-22): never while his Grand Cross runs or is due, else at once. */
function spawnChecks(sp, o) {
  const r = sp.atSpawn?.real;
  return {
    // never while the real Julius's own Grand Cross runs (state 8) or is still due (bit 3 clear, HP below the line)
    notDuringRealCross: !!r && r.state !== JT.crossState && (o.gcLine === 0 || r.hp >= o.gcLine || (r.jflags & JT.gcDone) !== 0),
    // after his cross when it ran or was due (and he cast while it was due); within 10 frames when nothing was due
    timing: sp.spawnedAfter !== null && (sp.running || (sp.due ? sp.realCast : sp.spawnedAfter <= 10)),
    // the module marks the twin as having cast (before its first update): it never casts
    gcBitAtSpawn: !!sp.atSpawn && (sp.atSpawn.twin.jflags & JT.gcDone) !== 0,
  };
}

/**
 * The Grand Cross checks of one timeline (gcWatch) and of the removal (JTR_KILLST, JTR_WAITED). The two "no cross
 * while the twin stands" checks only when spawnTwin's `guarded` (otherwise his later cast with the twin standing is the
 * documented behaviour; the counts stay in rep[<order>.gc]).
 */
function gcChecks(w, ram, guarded) {
  return {
    twinNeverState8: w.s.twinIn8 === 0,
    twinBitKept: w.s.twinWithoutBit === 0,
    ...(guarded ? { noCrossWhileTwin: w.s.crossWithTwin === 0, noRealCrossWhileTwin: w.s.twinWhileReal8 === 0 } : {}),
    twinNoStagger: w.s.twinIn11 === 0,
    realCastsAtMostOnce: w.s.realEntries + (w.s.priorCast ? 1 : 0) <= 1,
    killStateNot8: ram.killState !== JT.crossState,
    removalWaitShort: ram.waited < 100,
  };
}

async function globals(emu) {
  return {
    bossFlags: await emu.read(AOS.bossFlags, 16), globalFlags: await emu.read(AOS.globalFlags, 32), song: await emu.read(GAME.song, 16),
    xp: await emu.read(GAME.xp, 32), equip: [...(await emu.readBytes(GAME.equip, 6))], currentBoss: await emu.read(GAME.currentBoss, 32),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> JT.flagBit) & 1) === 1;

/** GenericSpriteDraw|1: Julius's draw callback without the twin (the multiplexer puts it back when the twin is gone). */
const DRAW_SPRITE = 0x0803b9d1;

/** Frames the harness waits for a twin whose HP ran out to be removed (it waits for a safe state). */
const REMOVAL_WAIT = 900;

/** Kill the real Julius (HP kept <= 3) with the bot, then advance his defeat dialogue until BossFlags bit 2. */
async function defeatReal(emu, o, shot, name) {
  const ev = { killFrames: null, flagFrames: null, defeatState: false };
  const j0 = await juliuses(emu, o);
  if (!j0.real) throw new Error('no real Julius to defeat');
  const addr = j0.real.addr;
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr),
    done: async (es) => {
      const j = es.find((e) => e.addr === addr);
      if (j && j.hp > 3 && j.state !== JT.defeatState && j.state !== 11) await emu.write(addr + 0x34, 16, 3);
      return !j || j.state === JT.defeatState;
    },
    maxFrames: 4000,
  });
  ev.killFrames = r.frames;
  ev.defeatState = r.done;
  ev.songAfterKill = await emu.read(GAME.song, 16);
  await shot(`${name}-defeat-0.png`);
  let n = 0;
  for (; n < 9000; ) {
    const g = await globals(emu);
    if (flagSet(g)) break;
    const st = (await emu.status()).aos;
    const rr = st.gameState === 4 && st.menuState === 1 && st.inputLock === 0 ? await emu.run(20) : await emu.press('A', 2, 10);
    must(rr, 'defeat dialogue');
    n += rr.ran ?? 12;
    if (n % 600 < 14) await toughen(emu);
  }
  ev.flagFrames = n;
  for (let k = 0; k < 40 && fightOn(await globals(emu)); k++) must(await emu.run(10), 'fight bit off');
  ev.after = await globals(emu);
  await shot(`${name}-defeat-1.png`);
  return ev;
}

/** From the fight savestate: twin mode, both kill orders. */
async function twinScenario(emu, o, name, { long, order, shot, checks, rep }) {
  // spawn at the threshold (after Julius's own Grand Cross when it runs or is still due); the Grand Cross watch of
  // this timeline starts here
  const w = gcWatch();
  const sp = await spawnTwin(emu, o, w);
  const { spawnedAfter, somaX } = sp;
  // a game frame can straddle the emulator's frame boundary (lag): let the spawning game frame finish
  must(await emu.run(2), 'settle');
  let j = await juliuses(emu, o);
  w.add(j);
  let ram = await jtRam(emu);
  const tw = j.twins[0] ?? null;
  rep[`${order}.spawn`] = {
    spawnedAfter, somaX, wait: { before: sp.before, running: sp.running, due: sp.due, realCast: sp.realCast, atSpawn: sp.atSpawn },
    twin: tw && { x: tw.x, y: tw.y, hp: tw.hp, state: tw.state, varA: tw.varA, jflags: hex(tw.jflags, 2), onDamaged: hex(tw.onDamaged) }, real: { hp: j.real.hp, state: j.real.state, jflags: hex(j.real.jflags, 2) }, ram,
  };
  checks[`${order}.twinAppearsOnce`] = spawnedAfter !== null && j.twins.length === 1;
  const sc = spawnChecks(sp, o);
  checks[`${order}.twinNotDuringRealCross`] = sc.notDuringRealCross;
  checks[`${order}.spawnAfterRealCross`] = sc.timing;
  checks[`${order}.twinGcBitAtSpawn`] = sc.gcBitAtSpawn;
  checks[`${order}.twinFresh`] = !!tw && tw.hp === o.amount && tw.varA === 0 && tw.state !== 1 && tw.onDamaged === o.wrapper;
  checks[`${order}.twinFarSide`] = !!tw && (somaX < 120 ? tw.x >= 120 : tw.x < 120);
  checks[`${order}.phaseTwin`] = ram.phase === 2 && ram.status === 2 && (await emu.read(GAME.currentBoss, 32)) === j.real.addr;
  // the page multiplexer (JTF_MUX): both Juliuses draw through jt_draw while the twin stands (juliusTwin-gfx.mjs checks the tiles)
  if (o.mux) checks[`${order}.drawWrapped`] = (await emu.read(j.real.addr + 4, 32)) === o.draw && !!tw && (await emu.read(tw.addr + 4, 32)) === o.draw;
  // the twin is drawn on screen within 2 seconds (it may enter with a move that hides it for a moment)
  let visibleAfter = null;
  for (let f = 0; f < 120 && visibleAfter === null; f += 2) {
    must(await emu.run(2), 'twin on screen');
    const jj = await juliuses(emu, o);
    w.add(jj);
    const t = jj.twins[0];
    if (t && (t.flags58 & 0x20) === 0 && t.x >= 0 && t.x < 240 && t.y >= 0 && t.y < 160) visibleAfter = f + 2;
  }
  rep[`${order}.spawn`].visibleAfter = visibleAfter;
  checks[`${order}.twinVisible`] = visibleAfter !== null;
  must(await emu.run(6), 'twin on screen');
  await shot(`${name}-${order}-1-twin.png`);
  const g0 = await globals(emu);

  if (order === 'main') {
    // both fight for `long` frames; the bot hits the real Julius, forced to 3 HP: he is held at 1
    await emu.write(j.real.addr + 0x34, 16, 3);
    const realAddr = j.real.addr;
    let minReal = 9999;
    let twinsMax = 0;
    let twinsMin = 9;
    let defeatSeen = false;
    let flagSeen = false;
    let fightDropped = false;
    let k = 0;
    const r = await chaseAndHit(emu, {
      pick: (es) => es.find((e) => e.addr === realAddr),
      maxFrames: long,
      done: async (es, st, n) => {
        w.add(splitJuliuses(es, o));
        const real = es.find((e) => e.addr === realAddr);
        const tws = es.filter((e) => e.id === JT.id && e.uid === JT.uid);
        if (real) minReal = Math.min(minReal, real.hp);
        if (real && real.state === JT.defeatState) defeatSeen = true;
        twinsMax = Math.max(twinsMax, tws.length);
        twinsMin = Math.min(twinsMin, tws.length);
        // harness: stray swings must not end the twin during this phase (its HP is topped up; its fall is tested next)
        if (n % 30 < 2 && tws[0] && tws[0].hp > 0 && tws[0].hp < o.amount) await emu.write(tws[0].addr + 0x34, 16, o.amount);
        if (Math.floor(n / 600) > k) {
          k = Math.floor(n / 600);
          const g = await globals(emu);
          if (flagSet(g)) flagSeen = true;
          if (!fightOn(g)) fightDropped = true;
          await shot(`${name}-${order}-2-both-${String(k).padStart(2, '0')}.png`);
        }
        return false;
      },
    });
    ram = await jtRam(emu);
    j = await juliuses(emu, o);
    rep[`${order}.hold`] = { frames: r.frames, swings: r.swings, minReal, twinsMax, twinsMin, holds: ram.holds, realHits: ram.realHits, realHp: j.real?.hp, twinHp: j.twins[0]?.hp, ram };
    checks[`${order}.realHeldAt1`] = ram.holds >= 1 && minReal >= 1 && !defeatSeen && j.real?.hp === 1;
    checks[`${order}.twinStays`] = twinsMin === 1 && twinsMax === 1;
    checks[`${order}.fightGoesOn`] = !flagSeen && !fightDropped;
    checks[`${order}.ranLong`] = r.frames >= long;

    // 2026-10-22: the bot hits the twin (its HP topped up): a phase-2 Julius from its first frame, so never the
    // stagger of state 11 (gcWatch); at least 3 hits, or the stagger check would say nothing (every third hit)
    const twAddr0 = j.twins[0]?.addr;
    const hits0 = ram.twinHits;
    const rh = await chaseAndHit(emu, {
      pick: (es) => es.find((e) => e.addr === twAddr0),
      maxFrames: Math.max(300, Math.min(900, Math.round(long / 2))),
      done: async (es) => {
        w.add(splitJuliuses(es, o));
        const t = es.find((e) => e.addr === twAddr0);
        if (t && t.hp > 0 && t.hp < o.amount) await emu.write(twAddr0 + 0x34, 16, o.amount);
        return false;
      },
    });
    ram = await jtRam(emu);
    rep[`${order}.twinHit`] = { frames: rh.frames, swings: rh.swings, hits: ram.twinHits - hits0, twinIn11: w.s.twinIn11, ram };
    checks[`${order}.twinTookHits`] = ram.twinHits - hits0 >= 3 && ram.dying === 0;
  }

  // the twin: HP to 3, the bot hits it until its HP runs out, then it must be removed
  j = await juliuses(emu, o);
  const twAddr = j.twins[0]?.addr;
  const before = await globals(emu);
  const realHpBefore = j.real.hp;
  await emu.write(twAddr + 0x34, 16, 3);
  const r2 = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === twAddr),
    done: async (es) => {
      w.add(splitJuliuses(es, o));
      return (await jtRam(emu)).dying >= 1;
    },
    maxFrames: 4000,
  });
  ram = await jtRam(emu);
  rep[`${order}.twinKill`] = { frames: r2.frames, swings: r2.swings, ram };
  // the removal waits for a state that allows it (JTO_UNSAFE). Before 2026-10-22 a twin whose HP ran out at the start
  // of its Grand Cross waited for its end (more than 300 frames, CopperSoul2026 424242); it never casts now, so state 9
  // (about 85 frames) is the longest wait (gcChecks: below 100); REMOVAL_WAIT stays generous
  let goneAfter = null;
  const states = []; // the twin's states while its removal waits: [state, frames] runs (sampled every 5 frames)
  for (let f = 0; f < REMOVAL_WAIT && goneAfter === null; f += 5) {
    must(await emu.run(5), 'twin removal');
    if (f === 15) await shot(`${name}-${order}-3-twin-falls.png`);
    const jj = await juliuses(emu, o);
    w.add(jj);
    const tw = jj.twins[0];
    if (!tw) goneAfter = f + 5;
    else if (states.length && states[states.length - 1][0] === tw.state) states[states.length - 1][1] += 5;
    else states.push([tw.state, 5]);
  }
  // the module notices the removal at its next frame hook (UpdateEntities deletes the twin after the hook ran)
  must(await emu.run(2), 'settle');
  ram = await jtRam(emu);
  const after = await globals(emu);
  j = await juliuses(emu, o);
  rep[`${order}.twinGone`] = { goneAfter, states, ram, before, after, realHp: j.real?.hp };
  checks[`${order}.twinHpRunsOut`] = r2.done;
  checks[`${order}.twinRemoved`] = goneAfter !== null && ram.phase === 3 && ram.status === 7;
  checks[`${order}.noExpNoGearNoMusic`] = after.xp === before.xp && after.equip.join() === before.equip.join() && after.song === before.song && after.song === g0.song;
  checks[`${order}.fightContinues`] = fightOn(after) && !flagSet(after) && !!j.real && j.real.hp >= 1 && j.real.state !== JT.defeatState;
  checks[`${order}.realUntouchedByTwinDeath`] = !!j.real && (order === 'main' ? j.real.hp === 1 : j.real.hp === realHpBefore || j.real.hp <= realHpBefore);
  checks[`${order}.currentBossIsReal`] = after.currentBoss === j.real?.addr;
  if (o.mux) checks[`${order}.drawUnwrapped`] = !!j.real && (await emu.read(j.real.addr + 4, 32)) === DRAW_SPRITE;
  // Grand Cross (2026-10-22): the whole timeline from the spawn wait to the removal
  rep[`${order}.gc`] = { ...w.s, guarded: sp.guarded, killState: ram.killState, waited: ram.waited };
  for (const [k, v] of Object.entries(gcChecks(w, ram, sp.guarded))) checks[`${order}.${k}`] = v;
  await shot(`${name}-${order}-4-twin-gone.png`);

  // the real Julius: his vanilla defeat
  const d = await defeatReal(emu, o, shot, `${name}-${order}`);
  rep[`${order}.defeat`] = d;
  checks[`${order}.vanillaDefeat`] = d.defeatState && flagSet(d.after) && !fightOn(d.after) && d.songAfterKill === JT.killSong;
}

/**
 * Review finding DS-EMU-2: the gym's hook-off toggle while the twin stands. The fight must still end only after both,
 * never with the twin left standing in an open room.
 */
async function toggleScenario(emu, o, name, { shot, checks, rep }) {
  const w = gcWatch();
  const sp = await spawnTwin(emu, o, w);
  must(await emu.run(12), 'spawn');
  let j = await juliuses(emu, o);
  w.add(j);
  rep['toggle.spawn'] = { spawnedAfter: sp.spawnedAfter, running: sp.running, due: sp.due, realCast: sp.realCast, atSpawn: sp.atSpawn };
  checks['toggle.twinSpawned'] = j.twins.length === 1 && (await jtRam(emu)).phase === 2;
  const sc = spawnChecks(sp, o);
  checks['toggle.twinNotDuringRealCross'] = sc.notDuringRealCross && sc.timing;
  checks['toggle.twinGcBitAtSpawn'] = sc.gcBitAtSpawn;
  const off = await mailbox(emu, 'toggle', { arg0: 0 });
  must(await emu.run(4), 'hooks off');
  const hookMask = await emu.read(0x0203f00a, 16);
  rep['toggle.off'] = { mailbox: off, hookOff: hex(await emu.read(0x0203f024, 16), 4), hookMask: hex(hookMask, 4) };
  checks['toggle.hooksOff'] = off.consumed && off.result === 0 && (hookMask & 0x10) === 0;
  await shot(`${name}-toggle-1-off.png`);
  // the bot hits the real Julius (forced to 3 HP) for 1200 frames: held at 1, no defeat while the twin stands
  const realAddr = j.real.addr;
  await emu.write(realAddr + 0x34, 16, 3);
  let defeatSeen = false;
  let flagSeen = false;
  let minTwins = 9;
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === realAddr),
    maxFrames: 1200,
    done: async (es) => {
      w.add(splitJuliuses(es, o));
      const real = es.find((e) => e.addr === realAddr);
      const tws = es.filter((e) => e.id === JT.id && e.uid === JT.uid);
      minTwins = Math.min(minTwins, tws.length);
      if (tws[0] && tws[0].hp > 0 && tws[0].hp < o.amount) await emu.write(tws[0].addr + 0x34, 16, o.amount); // stray swings
      if (!real || real.state === JT.defeatState) defeatSeen = true;
      if (flagSet(await globals(emu))) flagSeen = true;
      return false;
    },
  });
  let ram = await jtRam(emu);
  j = await juliuses(emu, o);
  rep['toggle.hold'] = { frames: r.frames, swings: r.swings, realHp: j.real?.hp, holds: ram.holds, minTwins, defeatSeen, flagSeen, ram };
  checks['toggle.realHeldWhileTwinStands'] = !defeatSeen && !flagSeen && j.real?.hp === 1 && ram.holds >= 1 && minTwins === 1;
  // the twin: HP to 3, hit it: removed through its own update although the hooks are off
  const before = await globals(emu);
  const twAddr = j.twins[0]?.addr;
  await emu.write(twAddr + 0x34, 16, 3);
  const r2 = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === twAddr),
    done: async (es) => {
      w.add(splitJuliuses(es, o));
      return (await jtRam(emu)).dying >= 1;
    },
    maxFrames: 4000,
  });
  let goneAfter = null;
  for (let f = 0; f < REMOVAL_WAIT && goneAfter === null; f += 5) {
    must(await emu.run(5), 'twin removal (hooks off)');
    if (f === 15) await shot(`${name}-toggle-2-twin-falls.png`);
    const jj = await juliuses(emu, o);
    w.add(jj);
    if (!jj.twins.length) goneAfter = f + 5;
  }
  ram = await jtRam(emu);
  const after = await globals(emu);
  rep['toggle.twin'] = { hitFrames: r2.frames, goneAfter, ram, before, after };
  // Grand Cross (2026-10-22): also with the hooks off (the twin's bit is entity RAM, written once at the spawn)
  rep['toggle.gc'] = { ...w.s, guarded: sp.guarded, killState: ram.killState, waited: ram.waited };
  const gc = gcChecks(w, ram, sp.guarded);
  checks['toggle.twinNeverCasts'] = gc.twinNeverState8 && gc.twinBitKept && gc.noCrossWhileTwin !== false && gc.noRealCrossWhileTwin !== false && gc.realCastsAtMostOnce;
  checks['toggle.killStateNot8'] = gc.killStateNot8 && gc.removalWaitShort;
  checks['toggle.twinRemovedWithHooksOff'] = r2.done && goneAfter !== null && ram.dying === 3;
  checks['toggle.twinNoExpGearMusic'] = after.xp === before.xp && after.equip.join() === before.equip.join() && after.song === before.song && !flagSet(after);
  // then Julius falls (vanilla defeat) with no twin left
  const d = await defeatReal(emu, o, shot, `${name}-toggle`);
  j = await juliuses(emu, o);
  rep['toggle.defeat'] = { ...d, twins: j.twins.length };
  checks['toggle.vanillaDefeatNoTwinLeft'] = d.defeatState && flagSet(d.after) && !fightOn(d.after) && j.twins.length === 0;
  // hooks back on: the module notices the removal, no new twin
  const on = await mailbox(emu, 'toggle', { arg0: 0 });
  must(await emu.run(300), 'hooks on');
  ram = await jtRam(emu);
  j = await juliuses(emu, o);
  rep['toggle.on'] = { mailbox: on, ram, twins: j.twins.length };
  checks['toggle.doneAfterHooksOn'] = on.consumed && ram.phase === 3 && ram.status === 7 && j.twins.length === 0;
  await shot(`${name}-toggle-3-end.png`);
}

async function refillScenario(emu, o, name, { shot, checks, rep }) {
  let j = await juliuses(emu, o);
  await emu.write(j.real.addr + 0x34, 16, o.threshold - 20);
  let after = null;
  for (let f = 1; f <= 10 && after === null; f++) {
    must(await emu.run(1), 'refill');
    const r = await juliuses(emu, o);
    if (r.real.hp > o.threshold) after = f;
  }
  must(await emu.run(120), 'after refill');
  j = await juliuses(emu, o);
  const ram = await jtRam(emu);
  rep.refill = { after, hp: j.real.hp, twins: j.twins.length, ram };
  checks.refilledOnce = after !== null && ram.phase === 4 && ram.status === 9 && j.real.hp === Math.min(9999, o.threshold - 20 + o.amount) && j.twins.length === 0;
  await shot(`${name}-refill-1.png`);
  // a second time below the threshold: no second refill
  await emu.write(j.real.addr + 0x34, 16, o.threshold - 20);
  must(await emu.run(60), 'no second refill');
  j = await juliuses(emu, o);
  checks.noSecondRefill = j.real.hp === o.threshold - 20;
  const d = await defeatReal(emu, o, shot, `${name}-refill`);
  rep.defeat = d;
  checks.vanillaDefeat = d.defeatState && flagSet(d.after) && !fightOn(d.after);
}

export async function runJuliusSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runJuliusSmoke', args: opts }, () => runJuliusSmokeLive(opts));
}

async function runJuliusSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readJtOptions(rom);
  const meta = readMeta(rom);
  const long = Number(opts.long ?? 3600);
  const checks = {};
  const rep = { rom, outDir, options: { ...o, update: hex(o.update), vanilla: hex(o.vanilla), wrapper: hex(o.wrapper), dying: hex(o.dying), pending: hex(o.pending) }, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  const shot = async (file) => {
    await emu.screenshot(file);
    rep.screenshots.push(path.join(outDir, file));
  };
  try {
    // the option block holds the twin HP the build asked for (the share of Julius's HP in this ROM, or the fixed HP)
    if (meta?.mods?.juliusTwin) {
      const want = expectedJtAmount(meta.mods.juliusTwin, o.maxHp);
      rep.twinHp = { maxHp: o.maxHp, amount: o.amount, want, params: meta.mods.juliusTwin };
      checks.twinHpAsBuilt = o.amount === want;
    }
    await newGameToControl(emu, { reuse: true });
    await emu.saveState(`${name}-control.state`);
    await gymTo(emu, { target: 'julius', tier: 'late', meta });
    const w = await waitUntil(emu, async (ents, st) => st.bossFight && ents.some((e) => e.id === JT.id && e.uid !== JT.uid && e.onDamaged === o.wrapper) && (await jtRam(emu)).phase === 1, { dir: 'RIGHT', maxFrames: 9000 });
    if (!w.ok) throw new Error('the Julius fight did not start (or the wrapper was not installed)');
    await toughen(emu);
    rep.fight = { frames: w.frames, ram: await jtRam(emu) };
    checks.fightWrapped = true;
    await shot(`${name}-0-fight.png`);
    const hp = await mailbox(emu, 'bossHp', { arg1: 0 });
    must(await emu.run(120), 'above the threshold');
    let j = await juliuses(emu, o);
    rep.above = { bossHp: hp, realHp: j.real?.hp, twins: j.twins.length, ram: await jtRam(emu) };
    checks.testHpIsThresholdPlus50 = hp.consumed && hp.result === 0 && j.real?.hp === o.threshold + 50;
    checks.nothingAboveThreshold = j.twins.length === 0 && (await jtRam(emu)).phase === 1 && j.real.hp === o.threshold + 50;
    await emu.saveState(`${name}-fight.state`);
    // with the hooks switched off (the core's debug kill switch) the hold must let go: Julius takes vanilla hits
    {
      const jr = (await juliuses(emu, o)).real;
      await emu.write(jr.addr + 0x34, 16, 3);
      await emu.write(JT.coreKill, 8, 1);
      const k = await chaseAndHit(emu, {
        pick: (es) => es.find((e) => e.addr === jr.addr),
        done: async (es) => {
          const x = es.find((e) => e.addr === jr.addr);
          return !x || x.hp <= 0 || x.state === JT.defeatState;
        },
        maxFrames: 3000,
      });
      const jx = (await juliuses(emu, o)).real;
      rep.killSwitch = { frames: k.frames, done: k.done, hp: jx?.hp, state: jx?.state, ram: await jtRam(emu) };
      checks.hooksOffReleaseJulius = k.done && (await jtRam(emu)).twin === 0 && (await juliuses(emu, o)).twins.length === 0;
      await emu.loadState(`${name}-fight.state`);
      await emu.clearFail();
    }
    if (!o.refill) {
      await twinScenario(emu, o, name, { long, order: 'main', shot, checks, rep });
      await emu.loadState(`${name}-fight.state`);
      await emu.clearFail();
      await twinScenario(emu, o, name, { long, order: 'reverse', shot, checks, rep });
      await emu.loadState(`${name}-fight.state`);
      await emu.clearFail();
      await toggleScenario(emu, o, name, { shot, checks, rep });
    } else {
      await refillScenario(emu, o, name, { shot, checks, rep });
    }
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), rep.screenshots.filter((f) => !/-both-0[2-5]/.test(f)).slice(0, 16), 4);
    j = await juliuses(emu, o);
    rep.slots = (await emu.status()).aos.slots;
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
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^jt-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runJuliusSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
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
