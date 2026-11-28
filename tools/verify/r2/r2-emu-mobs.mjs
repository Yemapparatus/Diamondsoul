#!/usr/bin/env node
// tools/verify/r2/r2-emu-mobs.mjs - the speed roll on the four boss types that are also common enemies (Creaking Skull,
// Manticore, Great Armor, Big Golem), on a DiamondSoul ruleset gym build (r2-roms.mjs) against a CONTROL copy of the
// same ROM whose four shared class bytes are zeroed (scratch file; every other byte equal).
//
//   node tools/verify/r2/r2-emu-mobs.mjs --rom <rs-SEED-gym.gba> --out <dir> [--json <file>] [--frames 1200]
//
// For every shared type the seed rolled, in both ROMs (one emulator at a time; same inputs):
//   mob   teleport beside a common copy (room record var A 0, placed by Fuse or vanilla), Soma idle, --frames frames:
//         the copy's animation clock per game frame (+0x0D countdown; Manticore: frame-index changes at +0x6E) and the
//         speed module's extra / skipped updates per main-entity game frame; then hit it: the name popup string id.
//         Pass: clock ratio rolled / control within 0.08 of the class (e.g. 0.70 for -30 %), module rate k/20 within
//         0.02, popup = the French entry 0x781+i whose text ends with +Sp / -Sp (control ROM: same popup, no speed change).
//   boss  gym to that type's boss, into the fight, Soma idle 600 frames: every frame the boss entities' 0x84 bytes;
//         the module's boss counters; then hit it: the popup. Pass: the boss traces of the rolled and the control ROM
//         are identical frame by frame (the roll does not touch the boss), boss counters 0, popup = 605 + id (untagged).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GBA, STRINGS, hex, montage, rd32, strAt } from './r2-lib.mjs';
import { AOS, AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl, roomPointer, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { enterFight, gymTo, must } from '../../emu/scripts/roomEffects-lib.mjs';

const ROOM_SLOT0 = 0x020012d0;
const SLOTS = 0x2e;
const ENT = 0x84;
const SPD_RAM = 0x0203f300;
const HUD_MSG = 0x02000420;
const ENEMY_TABLE = 0x080e9644;
const SHARED = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45 };
const SHARED_IDS = Object.values(SHARED);

const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
const frames = Number(opt.frames ?? 1200);
const romFile = path.resolve(opt.rom);
const name = path.basename(romFile, '.gba');
const meta = JSON.parse(fs.readFileSync(romFile.replace(/\.gba$/i, '.json'), 'utf8'));
const rom = fs.readFileSync(romFile);
const out = path.resolve(opt.out);
fs.mkdirSync(out, { recursive: true });
const cfg = parseInt(meta.spdConfig, 16);
const classOf = (b, id) => b[cfg - GBA + 0x18 + id];
const rolled = Object.entries(SHARED).filter(([, id]) => classOf(rom, id) & 0x1f);
// the control: the four shared class bytes zeroed
const ctl = Buffer.from(rom);
for (const id of SHARED_IDS) ctl[cfg - GBA + 0x18 + id] = 0;
const ctlFile = path.join(out, `${name}-control.gba`);
fs.writeFileSync(ctlFile, ctl);

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const tableUpdate = (id) => rd32(rom, ENEMY_TABLE + id * 0x24 + 4);
function ents(buf) {
  const o = [];
  for (let i = 0; i < SLOTS; i++) {
    const a = i * ENT;
    const update = u32(buf, a);
    if (!update) continue;
    o.push({ slot: i, update, id: buf[a + 0x36], varA: u16(buf, a + 0x30), hp: buf.readInt16LE(a + 0x34), x: buf.readInt32LE(a + 0x40) >> 16, flags59: buf[a + 0x59], bytes: Buffer.from(buf.subarray(a, a + ENT)) });
  }
  return o;
}
const spd = (b) => ({ extra: u32(b, 0x14), skip: u32(b, 0x18), bossExtra: u16(b, 0x1c), bossSkip: u16(b, 0x1e) });

async function toRecord(emu, rec) {
  const rp = await roomPointer(emu, rec.sector, rec.room);
  const { camX, camY, screenX, screenY } = rec.place;
  await emu.write(0x020003f8, 32, rp);
  await emu.write(0x020003fc, 32, ((camX & 0xffff) | ((camY & 0xffff) << 16)) >>> 0);
  await emu.write(0x02000400, 32, ((screenX & 0xffff) | ((screenY & 0xffff) << 16)) >>> 0);
  await emu.write(AOS.menuState, 8, 8);
  must(await emu.until(AOS.room, 32, '==', rp, 600), 'teleport');
  await waitForControl(emu, { maxFrames: 900, stableFrames: 20 });
}

/** Hits the nearest live entity of `id` (filter) until the item-name box shows one of `want` (or maxFrames). */
async function hitFor(emu, id, want, filter = () => true, maxFrames = 4000) {
  const seen = [];
  let hit = null;
  let t = null;
  for (let n = 0; n < maxFrames; n++) {
    const st = emu.lastStatus?.aos;
    let keys = 'none';
    if (st && st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (st && !inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else {
      const k = [];
      if (t != null && st) {
        const px = st.player.x;
        if (Math.abs(t - px) > 24 || n % 40 < 2) k.push(t < px ? 'LEFT' : 'RIGHT');
      }
      if (n % 14 < 3) k.push('B');
      if (n % 64 >= 40 && n % 64 < 50) k.push('A');
      keys = k.length ? k.join('+') : 'none';
    }
    await emu.keys(keys);
    must(await emu.run(1), 'hit');
    const e = ents(await emu.readBytes(ROOM_SLOT0, SLOTS * ENT)).filter((x) => x.id === id && x.hp > 0 && filter(x));
    t = e.length ? e.sort((a, b) => Math.abs(a.x - emu.lastStatus.aos.player.x) - Math.abs(b.x - emu.lastStatus.aos.player.x))[0].x : null;
    const box = await emu.readBytes(HUD_MSG, 4);
    const bid = u16(box, 0);
    if (box[2] > 0 && seen[seen.length - 1] !== bid) seen.push(bid);
    if (box[2] > 0 && want.includes(bid)) {
      hit = bid;
      break;
    }
  }
  await emu.keys('none');
  return { id: hit, seen: seen.map((x) => hex(x, 3)) };
}

async function measureMob(emu, state, key, rec, shotTag) {
  const id = SHARED[key];
  const upd = tableUpdate(id);
  await emu.loadState(state);
  await emu.clearFail();
  await mailbox(emu, 'god', { arg0: 1 });
  await toRecord(emu, rec);
  must(await emu.run(30), 'settle');
  const s0 = spd(await emu.readBytes(SPD_RAM, 0x24));
  const prev = new Map();
  let steps = 0;
  let stepFrames = 0;
  let mainGameFrames = 0;
  let lastF = null;
  const varAs = new Set();
  let instances = 0;
  const trace = crypto.createHash('sha1');
  for (let i = 0; i < frames; i++) {
    const r = must(await emu.run(1), 'measure');
    const f = r.status.aos.fc;
    const df = lastF === null ? 1 : (f - lastF) >>> 0;
    lastF = f;
    const all = ents(await emu.readBytes(ROOM_SLOT0, SLOTS * ENT));
    const mains = all.filter((e) => e.id === id && e.update === upd);
    instances = Math.max(instances, mains.length);
    for (const e of mains) {
      varAs.add(e.varA);
      trace.update(e.bytes.subarray(0, 0x60));
      const alive = e.hp > 0 && !(e.flags59 & 8);
      if (alive) mainGameFrames += df;
      const p = prev.get(e.slot);
      if (p && p.i === i - 1 && alive) {
        let d;
        if (key === 'manticore') d = p.b[0x6e] === e.bytes[0x6e] ? 0 : 1;
        else {
          d = p.b[0x0d] - e.bytes[0x0d];
          if (d < 0 || d > 3) d = null;
        }
        if (d !== null) {
          steps += d;
          stepFrames += df;
        }
      }
      prev.set(e.slot, { i, b: e.bytes });
    }
    if (i === frames >> 1) await emu.screenshot(`${shotTag}-mob.png`);
  }
  const s1 = spd(await emu.readBytes(SPD_RAM, 0x24));
  const alt = 0x781 + SHARED_IDS.indexOf(id);
  const pop = await hitFor(emu, id, [605 + id, alt], (e) => e.varA === 0);
  if (pop.id !== null) {
    must(await emu.run(8), 'popup');
    await emu.screenshot(`${shotTag}-mob-popup.png`);
  }
  return {
    room: `${rec.sector}:${rec.room}`,
    record: rec.record,
    instances,
    varA: [...varAs],
    stepsPerGameFrame: stepFrames ? +(steps / stepFrames).toFixed(4) : null,
    stepFrames,
    mainGameFrames,
    extra: s1.extra - s0.extra,
    skip: s1.skip - s0.skip,
    trace: trace.digest('hex').slice(0, 16),
    popup: { ...pop, text: pop.id !== null ? strAt(rom, rd32(rom, STRINGS + pop.id * 4)) : null },
    shots: [emu.out(`${shotTag}-mob.png`), emu.out(`${shotTag}-mob-popup.png`)],
  };
}

async function measureBoss(emu, state, key, shotTag) {
  const id = SHARED[key];
  const g = await gymTo(emu, state, key, meta);
  const f = await enterFight(emu, g, key, { maxFrames: 6000 });
  if (!f.fight) throw new Error(`${key}: the fight did not start`);
  const s0 = spd(await emu.readBytes(SPD_RAM, 0x24));
  const perFrame = [];
  const varAs = new Set();
  for (let i = 0; i < 600; i++) {
    must(await emu.run(1), 'boss');
    const b = ents(await emu.readBytes(ROOM_SLOT0, SLOTS * ENT)).filter((e) => e.id === id);
    for (const e of b) varAs.add(e.varA);
    perFrame.push(crypto.createHash('sha1').update(Buffer.concat(b.map((e) => e.bytes))).digest('hex').slice(0, 12));
  }
  await emu.screenshot(`${shotTag}-boss.png`);
  const s1 = spd(await emu.readBytes(SPD_RAM, 0x24));
  const alt = 0x781 + SHARED_IDS.indexOf(id);
  await mailbox(emu, 'bossHp', { arg1: 0 });
  const pop = await hitFor(emu, id, [605 + id, alt]);
  if (pop.id !== null) {
    must(await emu.run(8), 'popup');
    await emu.screenshot(`${shotTag}-boss-popup.png`);
  }
  return {
    entities: [...varAs],
    perFrame,
    bossExtra: s1.bossExtra - s0.bossExtra,
    bossSkip: s1.bossSkip - s0.bossSkip,
    popup: { ...pop, text: pop.id !== null ? strAt(rom, rd32(rom, STRINGS + pop.id * 4)) : null },
    shots: [emu.out(`${shotTag}-boss.png`), emu.out(`${shotTag}-boss-popup.png`)],
  };
}

const report = { rom: name, seed: meta.seed, rolled: rolled.map(([k, id]) => ({ type: k, cls: hex(classOf(rom, id), 2) })), types: {} };
const chosen = {};
for (const [which, file] of [['rolled', romFile], ['control', ctlFile]]) {
  const emu = await AosEmu.start({ rom: file, outDir: out });
  try {
    await newGameToControl(emu);
    const state = `${name}-${which}-control.state`;
    await emu.saveState(state);
    for (const [key, id] of rolled) {
      const r = (report.types[key] ??= { id: hex(id, 2), cls: hex(classOf(rom, id), 2) });
      const recs = meta.sharedRecords.filter((x) => x.id === id && x.kind === 'common' && x.place);
      let mob = null;
      for (const rec of chosen[key] ? [chosen[key]] : recs.slice(0, 4)) {
        try {
          mob = await measureMob(emu, state, key, rec, `${name}-${which}-${key}`);
          if (mob.instances > 0 && mob.stepFrames > frames / 4 && (chosen[key] || mob.stepsPerGameFrame > 0.05)) {
            chosen[key] = rec;
            break;
          }
        } catch (e) {
          mob = { error: e.message, room: `${rec.sector}:${rec.room}` };
        }
      }
      // the popup: when the bot did not get a hit in, other common copies of the type (popup only)
      for (const rec of recs.filter((x) => x !== chosen[key]).slice(0, 4)) {
        if (!mob || mob.popup?.id != null) break;
        try {
          await emu.loadState(state);
          await emu.clearFail();
          await mailbox(emu, 'god', { arg0: 1 });
          await toRecord(emu, rec);
          const alt = 0x781 + SHARED_IDS.indexOf(id);
          const pop = await hitFor(emu, id, [605 + id, alt], (e) => e.varA === 0);
          if (pop.id !== null) {
            must(await emu.run(8), 'popup');
            await emu.screenshot(`${name}-${which}-${key}-mob-popup.png`);
            mob.popup = { ...pop, text: strAt(rom, rd32(rom, STRINGS + pop.id * 4)), room: `${rec.sector}:${rec.room}` };
          }
        } catch (e) {
          mob.popupError = e.message;
        }
      }
      r[`mob_${which}`] = mob;
      try {
        r[`boss_${which}`] = await measureBoss(emu, state, key, `${name}-${which}-${key}`);
      } catch (e) {
        r[`boss_${which}`] = { error: e.message };
      }
      console.error(JSON.stringify({ which, key, mob: { room: mob?.room, inst: mob?.instances, spf: mob?.stepsPerGameFrame, extra: mob?.extra, skip: mob?.skip, pop: mob?.popup?.text, err: mob?.error }, boss: { extra: r[`boss_${which}`].bossExtra, skip: r[`boss_${which}`].bossSkip, pop: r[`boss_${which}`].popup?.text, err: r[`boss_${which}`].error } }));
    }
  } finally {
    const rep = await emu.close();
    report[`emulator_${which}`] = rep && { result: rep.result, fail: rep.fail, frames: rep.frames };
  }
}
for (const [key, id] of rolled) {
  const r = report.types[key];
  const c = classOf(rom, id);
  const k = c & 0x1f;
  const slower = !!(c & 0x80);
  const want = slower ? 1 - k / 20 : 1 + k / 20;
  const A = r.mob_rolled ?? {};
  const B = r.mob_control ?? {};
  const ratio = A.stepsPerGameFrame && B.stepsPerGameFrame ? +(A.stepsPerGameFrame / B.stepsPerGameFrame).toFixed(3) : null;
  const rate = A.mainGameFrames ? +((slower ? A.skip : A.extra) / A.mainGameFrames).toFixed(4) : null;
  const alt = 0x781 + SHARED_IDS.indexOf(id);
  const bA = r.boss_rolled ?? {};
  const bB = r.boss_control ?? {};
  const same = bA.perFrame && bB.perFrame ? bA.perFrame.filter((h, i) => h === bB.perFrame[i]).length : 0;
  r.summary = { want, ratio, rate, wantRate: k / 20, bossFramesIdentical: `${same}/${bA.perFrame?.length ?? 0}` };
  r.checks = {
    mobIsCommon: Array.isArray(A.varA) && A.varA.length > 0 && A.varA.every((v) => v === 0),
    mobSpeedChanged: ratio !== null && Math.abs(ratio - want) <= 0.08,
    moduleRate: rate !== null && Math.abs(rate - k / 20) <= 0.02,
    controlUnchanged: (B.extra ?? 1) === 0 && (B.skip ?? 1) === 0,
    mobPopupTagged: A.popup?.id === alt && (slower ? /-Sp$/ : /\+Sp$/).test(A.popup?.text ?? ''),
    bossVarANonZero: Array.isArray(bA.entities) && bA.entities.some((v) => v !== 0),
    bossTraceIdentical: !!bA.perFrame && same === bA.perFrame.length,
    bossCountersZero: bA.bossExtra === 0 && bA.bossSkip === 0,
    bossPopupUntagged: bA.popup?.id === 605 + id,
  };
  for (const x of [A, B, bA, bB]) delete x?.perFrame;
  r.pass = Object.values(r.checks).every(Boolean);
}
report.pass = rolled.length > 0 && Object.values(report.types).every((t) => t.pass) && report.emulator_rolled?.result === 'ok' && report.emulator_control?.result === 'ok';
const shots = Object.values(report.types).flatMap((t) => [...(t.mob_rolled?.shots ?? []), ...(t.boss_rolled?.shots ?? [])]);
report.montage = await montage(path.join(out, `${name}-speed-montage.png`), shots, 4);
fs.rmSync(ctlFile, { force: true });
if (opt.json) fs.writeFileSync(path.resolve(opt.json), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ rom: name, pass: report.pass, types: Object.fromEntries(Object.entries(report.types).map(([k, t]) => [k, { summary: t.summary, checks: t.checks }])) }, null, 1));
process.exitCode = report.pass ? 0 : 2;
