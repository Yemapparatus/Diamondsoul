#!/usr/bin/env node
// tools/emu/scripts/enemySpeed-smoke.mjs - DiamondSoul speed mods (Plus or minus speed, Graham always faster) in the
// window-free emulator (tools/emu). ROMs come from enemySpeed-roms.mjs (TEST BUILDS with the boss gym).
//
//   node tools/emu/scripts/enemySpeed-smoke.mjs <part> --roms <dir> [--out <dir>] [--json <file>] [--frames N]
//        [--targets a,b] [--rom-names es-allplus,es-allminus]
// parts:
//   tiers    movement per frame of Skeletons (room 0:6: the body parts their main entity drives) and Mermen (0:5)
//            in es-base and es-tier-p5..p10 (125 .. 150 % speed, the rolled faster tiers since 2026-10-22), p3 / p4
//            (115 / 120 %, no longer rolled: module checks) and m5..m10 (75 .. 50 %): path length (sum of
//            |dx| + |dy|, 16.16) per entity-frame, and the module's extra / skip counters per frame of a classified
//            main entity. Pass: each tier's Skeleton ratio to es-base within +-0.06 of 1 +- k/20, the counters within
//            2 % of k/20 (the module's exact rate), and the Skeleton ratios in the order of the tiers (the AI and the
//            game's RNG make the runs differ in detail; Mermen are reported, +-30 %).
//   bosses   for es-base, es-allplus and es-allminus (or --rom-names): each gym target (12): gym, walk in, follow the
//            intro into the fight, run --frames (600) with god mode while counting the module's boss extra / skip
//            updates and checking every frame that none happens while the boss gate is closed (fight bit off, an
//            event, an intro freeze or forced input), then kill the boss (bossHp 1 + a simple bot) and wait for its
//            BossFlags bit. Pass: no emulator failure, the fight started, no boss-only type changed by the roll
//            (es-allplus / es-allminus: never rolled since 2026-10-20), Graham only sped in his fight by Graham +Speed
//            (es-graham*), the four bosses that are also regular enemies faster (es-allplus) or slower (es-allminus)
//            in their fight only (their type's roll; enemySpeed-shared-smoke.mjs bosses measures them), and the kill
//            (when the bot manages it on es-base too) sets the boss's flag.
//   graham   es-graham50 (and es-graham100 with --graham100): Graham's fight at the forced speed for 3600 frames
//            (god mode, idle with an attack every second), screenshots every 600 frames, then the kill and his
//            defeat sequence. Pass: no emulator failure, extra updates of Graham's entities all through the fight,
//            none in the intro or after the killing hit, BossFlags bit 0 set.
//   names    es-mild-cs2026 (Fuse names), es-wild-is (IronSoul: many names shortened), es-glyphlink (the retired
//            glyph style in the settings) and es-allplus: shows the enemy-name popup (the game's own message slot
//            0x02000420/23) of the widest, a shortened, a without-comma, a slower and the shortest tagged name,
//            screenshots each and writes a zoomed montage. Pass: no emulator failure, no tagged name wider than
//            104 px (wider ones break the popup box; measured with test strings), every tag "+Sp" or "-Sp" at the end,
//            no arrow glyph (codes 147 / 148) anywhere.
//   depth    THE STACK RULE (speed.asm, 2026-11-07: the reboot found live on the site owner's stream): es-depth (every
//            regular type at 150 % but Peeping Eye 0x06, which keeps class 0) and es-depth-kaizo (Kaizo Graham alone: the
//            wrapper with Graham's final-form class only). In each vanilla room with a Peeping Eye (0:18, 0:20, 0:35),
//            behind other room entities: the eye keeps the address of its stack-local animation record in +0x68
//            (0x03007E90 = UpdateEntities' sp 0x03007EAC - 28 when it is entered as vanilla enters it); the entities in
//            the lower room slots are deleted the game's way (+0x59 bit 3), so the eye becomes the frame's first room
//            entity, which the wrapper's full path runs (the fast path ran it before); then --frames (300) frames one by
//            one. Pass: no emulator failure (the bug: the full path entered the update 24 bytes deeper, the eye read
//            its own saved return address as the record and the game rebooted within a frame), the eye alive and the
//            frame's first room entity in at least 30 frames, its record address 0x03007E90 in every frame.
//   all      every part.
// Kaizo Graham's final-form speed: kaizoGraham-smoke.mjs final.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from './aos-flow.mjs';
import { mailbox } from './gym-matrix.mjs';
import { ENEMY_IDS, FLAG_BITS, enterFight, gymTo, killBoss } from './roomEffects-lib.mjs';
import { GBA, decodeSpeedRam, enemyTypeRecords, hex, montage, roomEntities, ROOM_SLOT0, ROOM_SLOTS, ENTITY, safeOutDir, SPD_RAM } from './enemySpeed-lib.mjs';
import { TIERS } from './enemySpeed-roms.mjs';

const GYM_TARGETS = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius', 'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore'];
const DS_CORE = 0x0203f000;
const CORE_LASTOVR = 0x14;
const GF_CLOSED = 0x281;

function must(reply, what) {
  if (reply.fail) throw new Error(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`);
  return reply;
}

/** One frame with `keys`; returns status + speed RAM (+ room slots). */
async function sstep(emu, keys, { slots = false } = {}) {
  if (keys !== undefined) await emu.keys(keys);
  const r = must(await emu.run(1), 'step');
  const a = r.status.aos;
  const spd = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  const out = { f: a.fc, a, gf: parseInt(a.globalFlags, 16), fight: a.bossFight, bossFlags: parseInt(a.bossFlags, 16), spd };
  if (slots) out.slots = await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY);
  return out;
}

/** Camera-aware teleport (TeleportPlayer fields: room, camera x/y, player screen x/y; then menu state 8). */
async function teleportCam(emu, sector, room, camX, camY, sx, sy) {
  const rp = await roomPointer(emu, sector, room);
  await emu.write(0x020003f8, 32, rp);
  await emu.write(0x020003fc, 32, ((camX & 0xffff) | ((camY & 0xffff) << 16)) >>> 0);
  await emu.write(0x02000400, 32, ((sx & 0xffff) | ((sy & 0xffff) << 16)) >>> 0);
  await emu.write(AOS.menuState, 8, 8);
  must(await emu.until(AOS.room, 32, '==', rp, 600), 'teleport');
  return (await waitForControl(emu, { maxFrames: 900, stableFrames: 30 })).status.aos;
}

async function startOn(romFile, outDir, label) {
  const emu = await AosEmu.start({ rom: romFile, outDir });
  await newGameToControl(emu, { reuse: true });
  const state = `${label}-control.state`;
  await emu.saveState(state);
  return { emu, state };
}

// ================================================================================================ tiers
/**
 * Measured enemies (vanilla map). A Skeleton's main entity (0x080C34F9) is a controller that never moves; its visible
 * body is two part entities (0x080C4149, 0x080C43C5) that its update drives, so the group's path is the parts' path.
 * Mermen (0x08070B3D) move their main entity themselves (jumps out of the water: noisier). `mains` = the classified
 * (typed) entities whose frames the module's counters are compared with.
 */
export const TIER_SUBJECTS = [
  { name: 'Skeleton 0x02 (body parts driven by the main entity)', key: 'skeleton', sector: 0, room: 6, cam: [136, 48], screen: [120, 120], updates: [0x080c4149, 0x080c43c5], mains: [0x080c34f9], tolerance: 0.06, gate: true },
  { name: 'Merman 0x03 (main entity)', key: 'merman', sector: 0, room: 5, cam: [100, 0], screen: [120, 120], updates: [0x08070b3d], mains: [0x08070b3d], tolerance: 0.3, gate: false },
];
/** k of 20 frames and the direction of a tier's class byte. */
export const tierK = (cls) => cls & 0x1f;
export const tierExpected = (cls) => (cls & 0x80 ? 1 - tierK(cls) / 20 : 1 + tierK(cls) / 20);

export async function runTiers(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runTiers', args: opts }, () => runTiersLive(opts));
}

async function runTiersLive({ roms, out, frames = 1800, names: only = null }) {
  const names = only ?? ['es-base', ...Object.keys(TIERS).map((k) => `es-tier-${k}`)];
  const report = { part: 'tiers', frames, subjects: TIER_SUBJECTS.map((x) => ({ key: x.key, name: x.name, room: `${x.sector}:${x.room}` })), runs: [] };
  for (const n of names) {
    const file = path.join(roms, `${n}.gba`);
    const { emu, state } = await startOn(file, out, n);
    const tierName = n.startsWith('es-tier-') ? n.slice(8) : null;
    const rec = { rom: n, crc32: emu.ready.crc32, tier: tierName ? TIERS[tierName] : 0, subjects: {} };
    try {
      for (const sub of TIER_SUBJECTS) {
        await emu.loadState(state);
        await mailbox(emu, 'god', { arg0: 1 });
        await teleportCam(emu, sub.sector, sub.room, sub.cam[0], sub.cam[1], sub.screen[0], sub.screen[1]);
        must(await emu.run(30), 'settle');
        const r0 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
        const prev = new Map();
        let path16 = 0;
        let samples = 0;
        let mainFrames = 0;
        const phases = new Set();
        for (let i = 0; i < frames; i++) {
          const s = await sstep(emu, 'none', { slots: true });
          const all = roomEntities(s.slots);
          // classified main entities this frame (alive: HP > 0, not marked for deletion)
          mainFrames += all.filter((e) => sub.mains.includes(e.update) && e.hp > 0 && !(e.flags59 & 8)).length;
          phases.add(s.spd.phase);
          const es = all.filter((e) => sub.updates.includes(e.update));
          for (const e of es) {
            const k = `${e.slot}:${e.update}`;
            const p = prev.get(k);
            if (p) {
              const d = Math.abs(e.x - p.x) + Math.abs(e.y - p.y);
              if (d < 16 << 16) {
                path16 += d;
                samples++;
              }
            }
            prev.set(k, { x: e.x, y: e.y });
          }
          for (const k of [...prev.keys()]) if (!es.some((e) => `${e.slot}:${e.update}` === k)) prev.delete(k);
          if (i === 900) {
            const f = `tiers-${sub.key}-${n}.png`;
            await emu.screenshot(f);
            rec.subjects[sub.key] = { screenshot: emu.out(f) };
          }
        }
        const r1 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
        const extra = r1.extra - r0.extra;
        const skip = r1.skip - r0.skip;
        Object.assign((rec.subjects[sub.key] ??= {}), {
          entityFrames: samples,
          pxPerFrame: samples ? +(path16 / samples / 65536).toFixed(4) : null,
          extra,
          skip,
          mainFrames,
          // the module's own rate: extra (faster) or skipped (slower) updates per frame of a classified main entity
          counterRate: mainFrames ? +((rec.tier & 0x80 ? skip : extra) / mainFrames).toFixed(4) : null,
          phasesSeen: phases.size,
        });
      }
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
    }
    report.runs.push(rec);
  }
  const base = report.runs.find((r) => r.rom === 'es-base');
  for (const r of report.runs) {
    if (r === base) continue;
    const k = tierK(r.tier);
    r.expectedRatio = tierExpected(r.tier);
    r.expectedCounterRate = k / 20;
    r.pass = r.emulator?.result === 'ok' && !r.error;
    for (const sub of TIER_SUBJECTS) {
      const b = base?.subjects[sub.key]?.pxPerFrame;
      const x = r.subjects[sub.key];
      if (x && x.counterRate !== null) {
        x.counterExact = Math.abs(x.counterRate - r.expectedCounterRate) <= 0.02 * r.expectedCounterRate + 0.002;
        if (sub.gate && !x.counterExact) r.pass = false;
      }
      if (!b || !x?.pxPerFrame) {
        if (sub.gate) r.pass = false;
        continue;
      }
      x.ratio = +(x.pxPerFrame / b).toFixed(3);
      x.withinTolerance = Math.abs(x.ratio - r.expectedRatio) <= sub.tolerance;
      if (sub.gate && !x.withinTolerance) r.pass = false;
    }
  }
  // the Skeleton ratios follow the tiers' order (faster tiers move further, slower ones less)
  const gated = TIER_SUBJECTS.find((s) => s.gate);
  const sorted = report.runs.filter((r) => r !== base && r.subjects[gated.key]?.ratio != null).sort((a, b) => tierExpected(a.tier) - tierExpected(b.tier));
  report.order = sorted.map((r) => ({ rom: r.rom, expected: r.expectedRatio, ratio: r.subjects[gated.key].ratio, counterRate: r.subjects[gated.key].counterRate }));
  report.ordered = sorted.every((r, i) => i === 0 || r.subjects[gated.key].ratio > sorted[i - 1].subjects[gated.key].ratio);
  report.pass = !!base && base.emulator?.result === 'ok' && report.runs.filter((r) => r !== base).every((r) => r.pass) && report.ordered;
  return report;
}

// ================================================================================================ bosses
async function bossRun(emu, state, meta, target, { frames, shotPrefix, kill = true }) {
  const rec = { target, screenshots: [] };
  const shot = async (label) => {
    const f = `${shotPrefix}-${label}.png`;
    await emu.screenshot(f);
    rec.screenshots.push(emu.out(f));
  };
  const g = await gymTo(emu, state, target, meta);
  rec.arrived = g.target.room;
  rec.bossRoom = g.target.bossRoom;
  const r0 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  const f = await enterFight(emu, g, target);
  rec.fightStartFrames = f.frames;
  if (!f.fight) {
    rec.error = 'the fight did not start';
    await shot('x-nofight');
    return rec;
  }
  const r1 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  rec.beforeFight = { bossExtra: (r1.bossExtra - r0.bossExtra) & 0xffff, bossSkip: (r1.bossSkip - r0.bossSkip) & 0xffff };
  await shot('1-fight');
  let last = r1;
  let prevClosed = true;
  let closedChanges = 0;
  let gateMismatch = 0;
  let openFrames = 0;
  const why = { noFight: 0, event: 0, forced: 0 };
  let lastClosedAt = null;
  let bossExtra = 0;
  let bossSkip = 0;
  // lag: emulated frames in which the game's frame counter (0x02000000) did not advance (the game loop overran)
  let lagFrames = 0;
  let prevF = null;
  const lastOvrAddr = DS_CORE + CORE_LASTOVR;
  // run until the boss gate was open for `frames` frames (long intros: Legion ~1030 frames after the fight bit)
  let i = 0;
  for (; openFrames < frames && i < frames + 3000; i++) {
    const keys = i % 60 < 3 ? 'B' : 'none';
    const s = await sstep(emu, keys);
    if (prevF !== null && s.f === prevF) lagFrames++;
    prevF = s.f;
    const lastOvr = await emu.read(lastOvrAddr, 32);
    const closed = !s.fight || (s.gf & GF_CLOSED) !== 0 || ((s.a.fc - lastOvr) >>> 0) < 2;
    const de = (s.spd.bossExtra - last.bossExtra) & 0xffff;
    const ds = (s.spd.bossSkip - last.bossSkip) & 0xffff;
    if ((de || ds) && closed && prevClosed) closedChanges++;
    if ((de || ds) && !s.spd.bossGate) gateMismatch++;
    if (!closed) openFrames++;
    else {
      lastClosedAt = i;
      if (!s.fight) why.noFight++;
      if (s.gf & GF_CLOSED) why.event++;
      if (((s.a.fc - lastOvr) >>> 0) < 2) why.forced++;
    }
    bossExtra += de;
    bossSkip += ds;
    prevClosed = closed;
    last = s.spd;
    if (openFrames === Math.floor(frames / 2) && !closed) await shot('2-mid');
  }
  Object.assign(rec, { fightFrames: i, lagFrames, openFrames, closedWhy: why, lastClosedAt, bossExtra, bossSkip, closedChanges, gateMismatch, roomBoss: hex(last.roomBoss, 2), lastBoss: hex(last.lastBoss) });
  if (kill) {
    const ev = await killBoss(emu, target, { flagBit: FLAG_BITS[target], maxFrames: 4200, after: 60 });
    const r2 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
    rec.kill = { killFrame: ev.killFrame, fightOffFrame: ev.fightOffFrame, flagFrame: ev.flagFrame, framesRun: ev.framesRun, bossHpAgain: ev.bossHpAgain };
    rec.afterKill = { bossExtra: (r2.bossExtra - last.bossExtra) & 0xffff, bossSkip: (r2.bossSkip - last.bossSkip) & 0xffff };
    await shot('3-after-kill');
  }
  return rec;
}

export async function runBosses(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runBosses', args: opts }, () => runBossesLive(opts));
}

async function runBossesLive({ roms, out, frames = 600, targets = GYM_TARGETS, romNames = ['es-base', 'es-allplus', 'es-allminus'] }) {
  const report = { part: 'bosses', frames, runs: [] };
  for (const n of romNames) {
    const file = path.join(roms, `${n}.gba`);
    const meta = JSON.parse(fs.readFileSync(file.replace(/\.gba$/i, '.json'), 'utf8'));
    const { emu, state } = await startOn(file, out, n);
    try {
      for (const t of targets) {
        const idx = GYM_TARGETS.indexOf(t);
        let rec;
        try {
          await emu.clearFail();
          rec = await bossRun(emu, state, meta, t, { frames, shotPrefix: `${n}-${String(idx).padStart(2, '0')}-${t}` });
        } catch (e) {
          rec = { target: t, error: e.message };
        }
        const st = await emu.cmd('status', { allowError: true });
        rec.emulatorFail = st.fail ?? null;
        rec.rom = n;
        report.runs.push(rec);
        console.error(JSON.stringify({ rom: n, target: t, fight: rec.fightFrames ?? null, bossExtra: rec.bossExtra, bossSkip: rec.bossSkip, closed: rec.closedChanges, mismatch: rec.gateMismatch, kill: rec.kill, err: rec.error ?? null }));
      }
    } finally {
      const rep = await emu.close();
      for (const r of report.runs.filter((x) => x.rom === n)) r.emulator = rep && { result: rep.result, fail: rep.fail };
    }
  }
  // verdicts
  for (const r of report.runs) {
    const base = report.runs.find((x) => x.rom === 'es-base' && x.target === r.target);
    // since 2026-10-20 the roll changes no boss-only type: Graham +Speed (es-graham*) speeds Graham; the four bosses that
    // are also regular enemies (Creaking Skull, Manticore, Great Armor, Big Golem) take their type's roll in their fight
    const shared = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'].includes(r.target);
    const sped = (/graham/.test(r.rom) && r.target === 'graham') || (shared && /allplus/.test(r.rom));
    const slowed = shared && /allminus/.test(r.rom);
    const killable = base?.kill?.flagFrame != null;
    r.checks = {
      noEmulatorFailure: !r.emulatorFail && r.emulator?.result === 'ok',
      fightStarted: r.fightFrames > 0 && !r.error,
      changedInFight: sped ? r.bossExtra > 0 && r.bossSkip === 0 : slowed ? r.bossSkip > 0 && r.bossExtra === 0 : r.bossExtra === 0 && r.bossSkip === 0,
      // beforeFight: enterFight samples the boss entity every 4 frames, so the gate may open up to 4 frames earlier
      neverOutsideFight: (r.closedChanges ?? 0) === 0 && (r.gateMismatch ?? 0) === 0 && (r.beforeFight ? r.beforeFight.bossExtra + r.beforeFight.bossSkip <= 4 : true),
      gateOpened: (r.openFrames ?? 0) > 0,
      killedLikeBaseline: !killable || r.kill?.flagFrame != null,
    };
    r.pass = Object.values(r.checks).every(Boolean);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ graham
export async function runGraham(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runGraham', args: opts }, () => runGrahamLive(opts));
}

async function runGrahamLive({ roms, out, frames = 3600, names = ['es-graham50'] }) {
  const report = { part: 'graham', frames, runs: [] };
  for (const n of names) {
    const file = path.join(roms, `${n}.gba`);
    const meta = JSON.parse(fs.readFileSync(file.replace(/\.gba$/i, '.json'), 'utf8'));
    const { emu, state } = await startOn(file, out, n);
    const rec = { rom: n, crc32: emu.ready.crc32, screenshots: [] };
    const shot = async (label) => {
      const f = `${n}-graham-${label}.png`;
      await emu.screenshot(f);
      rec.screenshots.push(emu.out(f));
    };
    try {
      const g = await gymTo(emu, state, 'graham', meta);
      rec.arrived = g.target.room;
      const r0 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
      const f = await enterFight(emu, g, 'graham');
      const r1 = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
      rec.introFrames = f.frames;
      rec.introBossExtra = (r1.bossExtra - r0.bossExtra) & 0xffff;
      if (!f.fight) throw new Error('the fight did not start');
      await shot('0-fight');
      let last = r1;
      let extra = 0;
      let windows = [];
      let w = 0;
      let lastF = null;
      let frozenFrames = 0;
      const forms = new Map();
      for (let i = 0; i < frames; i++) {
        const keys = i % 60 < 3 ? 'B' : i % 240 < 20 ? 'LEFT' : i % 240 >= 120 && i % 240 < 140 ? 'RIGHT' : 'none';
        const s = await sstep(emu, keys, { slots: i % 30 === 0 });
        if (lastF !== null && s.f === lastF) frozenFrames++;
        lastF = s.f;
        const de = (s.spd.bossExtra - last.bossExtra) & 0xffff;
        extra += de;
        w += de;
        last = s.spd;
        if (s.slots) for (const e of roomEntities(s.slots).filter((x) => x.id === 0x6f && x.hp > 0)) forms.set(hex(e.update), Math.max(forms.get(hex(e.update)) ?? 0, e.hp));
        if ((i + 1) % 600 === 0) {
          windows.push(w);
          w = 0;
          await shot(`${(i + 1) / 600}-t${i + 1}`);
        }
      }
      Object.assign(rec, { fightFrames: frames, bossExtra: extra, extraPer600: windows, fightingForms: Object.fromEntries(forms), frozenFrames });
      rec.kill = await killGraham(emu, { maxFrames: 12000, after: 600, shot });
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
    }
    rec.checks = {
      noEmulatorFailure: rec.emulator?.result === 'ok',
      ranFullFight: rec.fightFrames === frames && !rec.error,
      introUnchanged: rec.introBossExtra === 0,
      spedAllThrough: Array.isArray(rec.extraPer600) && rec.extraPer600.length === Math.floor(frames / 600) && rec.extraPer600.every((x) => x > 0),
      defeated: rec.kill?.flagFrame != null,
      unchangedAfterKill: rec.kill?.flagFrame != null && rec.kill.changedWhileFightOff === 0 && rec.kill.changedInDefeatStates === 0,
    };
    rec.pass = Object.values(rec.checks).every(Boolean);
    report.runs.push(rec);
  }
  report.pass = report.runs.every((r) => r.pass);
  return report;
}


// ------------------------------------------------------------------------------------------------ Graham's kill
const GRAHAM_CORE = 0x080d5df5;
const GRAHAM_FORMS = [0x080d42a9, 0x080d32f9];
/**
 * Kills Graham: mailbox bossHp 1 (every 0x6F entity), then a bot walks to his fighting form (first form 0x080D42A9,
 * second form 0x080D32F9; never the core 0x080D5DF5, which only directs the fight) and attacks with ground and jump
 * attacks, re-sending bossHp when a new form appears. Every frame it reads the speed module's counters and records
 * any change while the fight bit is off or the core is in its killing-hit / defeat states (0xE0 / 0xF0).
 */
async function killGraham(emu, { maxFrames = 12000, after = 600, shot }) {
  const ev = { fightOffFrame: null, flagFrame: null, framesRun: 0, forms: {}, coreStates: [], changedWhileFightOff: 0, changedInDefeatStates: 0, bossHpSent: 0 };
  await mailbox(emu, 'bossHp', { arg1: 1 });
  ev.bossHpSent++;
  let last = decodeSpeedRam(await emu.readBytes(SPD_RAM, 0x24));
  let lastHpAt = 0;
  let tx = null;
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
      if (dir && (Math.abs(tx - px) > 28 || n % 30 < 4)) k.push(dir);
      if (n % 14 < 3) k.push('B');
      if (n % 64 >= 40 && n % 64 < 52) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    const s = await sstep(emu, keys, { slots: true });
    const ents = roomEntities(s.slots).filter((e) => e.id === 0x6f);
    const core = ents.find((e) => e.update === GRAHAM_CORE);
    if (core && ev.coreStates[ev.coreStates.length - 1]?.state !== hex(core.state, 2)) ev.coreStates.push({ frame: n, state: hex(core.state, 2) });
    // the bot often misses his first form (it lands for a few frames only): after 3000 frames without its fireball
    // phase, start it as its damage callback (+0x16 |= 2) and its state 3 (state 0xE0) do; after 2400 frames of that
    // phase without the hit that ends it, start the transformation (state 5) like that callback; reported as forced
    const f1 = ents.find((e) => e.update === GRAHAM_FORMS[0]);
    if (f1) {
      if (f1.state !== (ev._f1State ?? -1)) {
        ev._f1State = f1.state;
        ev._f1Since = n;
      }
      const at = ROOM_SLOT0 + (f1.slot - 0x1b) * ENTITY;
      const force = async (state, what) => {
        await emu.write(at + 0x16, 16, (await emu.read(at + 0x16, 16)) | 2);
        await emu.write(at + 0x0c, 8, 0);
        await emu.write(at + 0x0b, 8, 0);
        await emu.write(at + 0x0a, 8, state);
        (ev.forced ??= []).push({ frame: n, what });
      };
      if (f1.state === 0xe0) ev._sawE0 = true;
      if (f1.state === 6 && n >= 3000 && !ev._sawE0) {
        ev._sawE0 = true;
        await force(0xe0, 'fireball phase');
      } else if (f1.state === 0xe0 && n - ev._f1Since >= 2400) await force(5, 'transformation');
    }
    const forms = ents.filter((e) => GRAHAM_FORMS.includes(e.update) && e.hp > 0);
    for (const f of forms) ev.forms[hex(f.update)] = Math.max(ev.forms[hex(f.update)] ?? 0, f.hp);
    if (forms.length) tx = forms[0].x >> 16;
    if (ev.flagFrame === null && forms.some((f) => f.hp > 1) && n - lastHpAt > 120 && inControl(s.a)) {
      await mailbox(emu, 'bossHp', { arg1: 1 });
      ev.bossHpSent++;
      lastHpAt = n;
    }
    const changed = ((s.spd.bossExtra - last.bossExtra) & 0xffff) + ((s.spd.bossSkip - last.bossSkip) & 0xffff) + (s.spd.extra - last.extra);
    if (changed && !s.fight && ev.fightOffFrame !== null && n > ev.fightOffFrame + 1) ev.changedWhileFightOff += changed;
    if (changed && core && (core.state === 0xe0 || core.state === 0xf0)) {
      ev.changedInDefeatStates += changed;
      if ((ev.detail ??= []).length < 24) ev.detail.push({ frame: n, core: hex(core.state, 2), fight: s.fight, gate: s.spd.bossGate, last: hex(s.spd.lastBoss), ents: ents.map((e) => `${hex(e.update)}:s${e.state.toString(16)}:hp${e.hp}`) });
    }
    last = s.spd;
    if (ev.fightOffFrame === null && !s.fight) ev.fightOffFrame = n;
    if (ev.flagFrame === null && s.bossFlags & 1) {
      ev.flagFrame = n;
      await shot('8-defeat');
    }
    if (ev.flagFrame !== null && n - ev.flagFrame >= after) break;
  }
  await emu.keys('none');
  ev.framesRun = n;
  for (const k of ['_f1State', '_f1Since', '_sawE0']) delete ev[k];
  await shot('9-after-kill');
  return ev;
}

// ================================================================================================ names
const MSG_ID = 0x02000420;
const MSG_KIND = 0x02000423;
/** src/engines/diamond/mods/enemySpeed.ts SPEED_NAME_MAX_PX (measured: wider names break the popup box). */
const NAME_MAX_PX = 104;
export async function runNames(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runNames', args: opts }, () => runNamesLive(opts));
}

async function runNamesLive({ roms, out }) {
  const report = { part: 'names', maxPx: NAME_MAX_PX, runs: [] };
  for (const n of ['es-mild-cs2026', 'es-wild-is', 'es-glyphlink', 'es-allplus']) {
    const file = path.join(roms, `${n}.gba`);
    if (!fs.existsSync(file)) continue;
    const rom = fs.readFileSync(file);
    const u32 = (a) => rom.readUInt32LE(a - GBA);
    const width = (c) => (c >= 32 ? rom[0x080e2ec1 + 4 * (c - 32) - GBA] : 0);
    // tagged names = EN enemy-name pointers into the speed string block 0x087B9100..0x087BC000
    const tagged = [];
    for (let id = 0; id < 113; id++) {
      const p = u32(0x08506b38 + (605 + id) * 4);
      if (p < 0x087b9100 || p >= 0x087bc000) continue;
      const t = [];
      for (let k = 2; k < 64; k++) {
        const c = rom[p - GBA + k];
        if (c === 6 && rom[p - GBA + k + 1] === 10) break;
        t.push(c);
      }
      tagged.push({ id, px: t.reduce((x, c) => x + width(c), 0), glyph: t.some((c) => c === 147 || c === 148), text: t.map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c}>`)).join('') });
    }
    tagged.sort((a, b) => b.px - a.px);
    const pick = [];
    const add = (t) => t && !pick.includes(t) && pick.push(t);
    tagged.slice(0, 3).forEach(add);
    // Fuse names that lost the comma before the tag (too wide with it) or were shortened: "...W-<g>+Sp"
    tagged.filter((t) => /[^ ,][+-]Sp$/.test(t.text)).slice(0, 2).forEach(add);
    add(tagged.find((t) => /-Sp$/.test(t.text)));
    add(tagged.find((t) => / [+-]Sp$/.test(t.text)));
    add(tagged[tagged.length - 1]);
    const { emu, state } = await startOn(file, out, n);
    const rec = {
      rom: n,
      taggedCount: tagged.length,
      widest: tagged[0] ?? null,
      overLimit: tagged.filter((t) => t.px > NAME_MAX_PX),
      glyphNames: tagged.filter((t) => t.glyph).length,
      notSpTag: tagged.filter((t) => !/[+-]Sp$/.test(t.text)),
      withoutComma: tagged.filter((t) => /[^ ,][+-]Sp$/.test(t.text)).length,
      shown: [],
    };
    try {
      for (const t of pick) {
        await emu.loadState(state);
        await emu.write(MSG_ID, 16, 605 + t.id);
        await emu.write(MSG_KIND, 8, 2);
        must(await emu.run(40), 'popup');
        const f = `${n}-name-${t.id.toString(16).padStart(2, '0')}.png`;
        await emu.screenshot(f);
        rec.shown.push({ ...t, screenshot: emu.out(f) });
      }
      rec.montage = montage(emu.out(`${n}-names-montage.png`), rec.shown.map((x) => x.screenshot), { x: 96, y: 136, w: 144, h: 24, scale: 3 });
    } catch (e) {
      rec.error = e.message;
    } finally {
      const rep = await emu.close();
      rec.emulator = rep && { result: rep.result, fail: rep.fail };
    }
    rec.pass = !rec.error && rec.emulator?.result === 'ok' && rec.shown.length > 0 && rec.overLimit.length === 0 && rec.glyphNames === 0 && rec.notSpTag.length === 0;
    report.runs.push(rec);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ depth
/** Peeping Eye 0x06: its update, and where it keeps its animation record when entered at UpdateEntities' sp. */
export const DEPTH_EYE = { id: 0x06, update: 0x08087dc1, record: 0x03007eac - 28 };
export const DEPTH_ROMS = ['es-depth', 'es-depth-kaizo'];

export async function runDepth(opts) {
  return cachedSmoke({ url: import.meta.url, fn: 'runDepth', args: opts }, () => runDepthLive(opts));
}

async function runDepthLive({ roms, out, frames = 300, names = DEPTH_ROMS }) {
  const report = { part: 'depth', frames, eye: { update: hex(DEPTH_EYE.update), record: hex(DEPTH_EYE.record) }, runs: [] };
  for (const n of names) {
    const file = path.join(roms, `${n}.gba`);
    const rooms = [];
    for (const r of enemyTypeRecords(fs.readFileSync(file), [DEPTH_EYE.id])) if (!rooms.some((x) => x.sector === r.sector && x.room === r.room)) rooms.push(r);
    const { emu, state } = await startOn(file, out, n);
    const run = { rom: n, crc32: emu.ready.crc32, rooms: [] };
    try {
      for (const rec of rooms) {
        const x = { room: `${rec.sector}:${rec.room}`, record: rec.record };
        run.rooms.push(x);
        await emu.loadState(state);
        await mailbox(emu, 'god', { arg0: 1 });
        await teleportCam(emu, rec.sector, rec.room, Math.max(0, rec.x - 120), Math.max(0, rec.y - 120), 60, 80);
        must(await emu.run(30), 'settle');
        const ents = roomEntities(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY));
        const eye = ents.find((e) => e.update === DEPTH_EYE.update && e.hp > 0);
        if (!eye) {
          x.error = 'no live Peeping Eye in the room';
          continue;
        }
        x.eyeSlot = hex(eye.slot, 2);
        x.recordBefore = hex(eye.bytes.readUInt32LE(0x68));
        const before = ents.filter((e) => e.slot < eye.slot);
        x.deleted = before.map((e) => `${hex(e.slot, 2)}:${hex(e.update)}`);
        if (!before.length) {
          x.error = 'the eye is the first room entity already';
          continue;
        }
        // the game's own deletion: UpdateEntities frees an entity after its update when +0x59 bit 3 is set
        for (const e of before) await emu.write(ROOM_SLOT0 + (e.slot - 0x1b) * ENTITY + 0x59, 8, e.flags59 | 8);
        x.first = 0;
        x.badRecord = [];
        x.ran = 0;
        for (let i = 0; i < frames; i++) {
          const r = await emu.run(1);
          if (r.fail) {
            x.fail = { ...r.fail, frame: i };
            break;
          }
          x.ran++;
          const now = roomEntities(await emu.readBytes(ROOM_SLOT0, ROOM_SLOTS * ENTITY));
          const e = now.find((y) => y.slot === eye.slot);
          if (!e || e.update !== DEPTH_EYE.update) {
            x.eyeGone = i;
            break;
          }
          if (now[0]?.slot === eye.slot) x.first++;
          const p = e.bytes.readUInt32LE(0x68);
          if (e.bytes[0x6c] & 8 && p !== DEPTH_EYE.record && x.badRecord.length < 8) x.badRecord.push({ frame: i, record: hex(p) });
        }
        if (x.fail) {
          await emu.screenshot(`${n}-${rec.sector}-${rec.room}-fail.png`, { allowStale: true }).catch(() => {});
          await emu.cmd('clearfail'); // the next room starts from the saved state; the report keeps the failure
        }
        x.pass = !x.fail && x.eyeGone === undefined && x.ran === frames && x.first >= 30 && x.badRecord.length === 0 && x.recordBefore === hex(DEPTH_EYE.record);
      }
    } catch (e) {
      run.error = e.message;
    } finally {
      const rep = await emu.close();
      run.emulator = rep && { result: rep.result, fail: rep.fail };
    }
    run.pass = !run.error && run.rooms.length > 0 && run.rooms.every((x) => x.pass) && !run.rooms.some((x) => x.fail);
    report.runs.push(run);
  }
  report.pass = report.runs.length > 0 && report.runs.every((r) => r.pass);
  return report;
}

// ================================================================================================ CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const part = argv[0];
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const roms = path.resolve(opt('--roms', '.'));
  const out = safeOutDir(opt('--out', path.join(roms, '..')));
  const frames = opt('--frames') ? Number(opt('--frames')) : undefined;
  const targets = opt('--targets') ? opt('--targets').split(',') : undefined;
  const romNames = opt('--rom-names') ? opt('--rom-names').split(',') : undefined;
  const parts = part === 'all' ? ['tiers', 'graham', 'names', 'bosses', 'depth'] : [part];
  const run = async () => {
    const reports = {};
    for (const p of parts) {
      if (p === 'tiers') reports.tiers = await runTiers({ roms, out, ...(frames ? { frames } : {}), ...(romNames ? { names: romNames } : {}) });
      else if (p === 'bosses') reports.bosses = await runBosses({ roms, out, ...(frames ? { frames } : {}), ...(targets ? { targets } : {}), ...(romNames ? { romNames } : {}) });
      else if (p === 'graham') reports.graham = await runGraham({ roms, out, ...(frames ? { frames } : {}), names: romNames ?? (argv.includes('--graham100') ? ['es-graham50', 'es-graham100'] : ['es-graham50']) });
      else if (p === 'names') reports.names = await runNames({ roms, out });
      else if (p === 'depth') reports.depth = await runDepth({ roms, out, ...(frames ? { frames } : {}), ...(romNames ? { names: romNames } : {}) });
      else throw new Error(`unknown part ${p}`);
    }
    return reports;
  };
  run().then(
    (r) => {
      const file = opt('--json');
      if (file) fs.writeFileSync(path.resolve(file), JSON.stringify(r, null, 1));
      for (const [k, v] of Object.entries(r)) console.log(JSON.stringify({ part: k, pass: v.pass }));
      process.exitCode = Object.values(r).every((v) => v.pass) ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
