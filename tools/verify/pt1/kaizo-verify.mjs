#!/usr/bin/env node
// tools/verify/pt1/kaizo-verify.mjs - independent check of Kaizo Graham's final-form +25 %: two ROMs (final-form speed
// on / off) driven with IDENTICAL frame-indexed inputs and RAM pokes from the start of the fight:
//   * phases 1, 2 and the transformation must play identically: a per-frame trace (core, first form, its fireballs,
//     Soma, the room census) compared frame by frame; the first divergence must not come before the final form;
//   * the final form, 1800 frames, Soma idle (god mode): per GAME frame (frame counter), the attack director's timed
//     sub-states 2.0 / 2.1 lengths, the animation-frame changes of the body, head and hands; lag frames;
//   * the kill: body at 1 HP, scripted jump attacks; BossFlags bit 0.
//   node tools/verify/pt1/kaizo-verify.mjs --a <nospeed.gba> --b <final.gba> --out <dir> [--tag name]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl, newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { enterBossRoom, gymTo, mailbox, montage, must, parseArgs, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { BOSSFLAGS, FC, room, scratchDir, stat, writeJson } from './pt1-lib.mjs';

const G = { core: 0x080d5df5, form1: 0x080d42a9, body: 0x080d32f9, head: 0x080d34fd, hands: 0x080d374d, director: 0x080d3b8d, fireball: 0x080d5455 };
const args = parseArgs(process.argv.slice(2));
const out = scratchDir(path.join(args.out, args.tag ?? 'kaizo'));
const P1 = 900;

async function runOne(romFile, label, stateFrom = null) {
  const meta = JSON.parse(fs.readFileSync(romFile.replace(/\.gba$/i, '.json'), 'utf8'));
  const emu = await AosEmu.start({ rom: romFile, outDir: out });
  const rec = { rom: path.basename(romFile), label, trace: [], marks: {}, shots: [] };
  const shot = async (f) => {
    await emu.screenshot(`${label}-${f}.png`);
    rec.shots.push(path.join(out, `${label}-${f}.png`));
  };
  try {
    if (stateFrom) {
      // the same machine state as the other ROM's run (both ROMs differ only in the DiamondSoul block)
      await emu.loadState(stateFrom);
      await emu.clearFail();
      rec.loadedFrom = stateFrom;
    } else {
      await newGameToControl(emu);
      const a = await gymTo(emu, { target: 'graham', tier: 'late', meta });
      const dir = await enterBossRoom(emu, a.target);
      const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.update === G.form1 && e.hp > 0) && es.some((e) => e.update === G.core && e.state === 3) && st.inputLock === 0, { dir, maxFrames: 9000 });
      if (!w.ok) throw new Error('fight did not start');
      await toughen(emu);
      await emu.saveState(path.join(out, 'fight-start.state'));
    }
    const fcStart = await emu.read(FC, 32);
    // ---- deterministic part: inputs depend on the frame index only
    let i = 0;
    let phase = 'p1';
    const keysAt = (k) => {
      const ks = [];
      if (k % 90 < 8) ks.push('A');
      if (k % 14 < 3) ks.push('B');
      if (k % 240 < 60) ks.push('LEFT');
      else if (k % 240 >= 120 && k % 240 < 180) ks.push('RIGHT');
      return ks.join('+') || 'none';
    };
    for (; i < 12000; i++) {
      if (i % 60 === 0) await toughen(emu);
      // pokes at fixed frames (identical in both runs)
      const es0 = await room(emu);
      const f1 = es0.find((e) => e.update === G.form1);
      if (i === P1 && f1) await emu.write(f1.addr + 0x34, 16, 1);
      if (phase === 'p1' && i >= P1 + 1500 && f1 && f1.state !== 0xe0 && i % 300 === 0) {
        // force the fireball phase as the form's damage callback / state 3 do (deterministic frame)
        const b = await emu.readBytes(f1.addr + 0x16, 2);
        await emu.write(f1.addr + 0x16, 16, b.readUInt16LE(0) | 2);
        await emu.write(f1.addr + 0x0c, 8, 0);
        await emu.write(f1.addr + 0x0b, 8, 0);
        await emu.write(f1.addr + 0x0a, 8, 0xe0);
        rec.marks.forcedP2 = i;
      }
      if (phase === 'p2' && i >= rec.marks.p2 + 600 && f1 && f1.state === 0xe0) {
        await emu.write(f1.addr + 0x0c, 8, 0);
        await emu.write(f1.addr + 0x0b, 8, 0);
        await emu.write(f1.addr + 0x0a, 8, 5);
        rec.marks.forcedP3 = i;
      }
      await emu.keys(phase === 'trans' ? (i % 12 < 2 ? 'A' : 'none') : keysAt(i));
      must(await emu.run(1), 'run');
      const es = await room(emu);
      const fc = await emu.read(FC, 32);
      const core = es.find((e) => e.update === G.core);
      const ff = es.find((e) => e.update === G.form1);
      const st = emu.lastStatus.aos;
      rec.trace.push(`${core ? `${core.state}.${core.sub}` : '-'}|${ff ? `${ff.state}.${ff.sub},${ff.x},${ff.y},${ff.hp}` : '-'}|${es.filter((e) => e.update === G.fireball).length}|${st.player.x},${st.player.y}|${es.length}|${(fc - fcStart) >>> 0}`);
      if (phase === 'p1' && ff && ff.state === 0xe0) {
        phase = 'p2';
        rec.marks.p2 = i;
        await shot('p2');
      }
      if (phase === 'p2' && (!ff || ff.state === 5)) {
        phase = 'trans';
        rec.marks.trans = i;
      }
      const body = es.find((e) => e.update === G.body);
      if (phase === 'trans' && body && body.state === 1 && !ff) {
        rec.marks.final = i;
        break;
      }
      if (i === 450) await shot('p1');
    }
    if (rec.marks.final === undefined) throw new Error(`final form not reached (phase ${phase})`);
    await shot('final-start');
    // ---- the final form: 1800 frames, Soma idle
    const fc0 = await emu.read(FC, 32);
    const dirLog = [];
    const anim = { body: [0, 0], head: [0, 0], hands: [0, 0], director: [0, 0] };
    const prev = new Map();
    let lag = 0;
    let lastFc = fc0;
    for (let k = 0; k < 1800; k++) {
      if (k % 60 === 0) await toughen(emu);
      await emu.keys('none');
      must(await emu.run(1), 'final');
      const fc = await emu.read(FC, 32);
      const g = (fc - lastFc) >>> 0;
      if (g !== 1) lag++;
      lastFc = fc;
      const es = await room(emu);
      for (const [name, u] of Object.entries({ body: G.body, head: G.head, hands: G.hands, director: G.director })) {
        for (const e of es.filter((x) => x.update === u)) {
          const p = prev.get(e.slot);
          if (p && p.update === u && e.state !== 0 && e.state < 0xe0) {
            anim[name][1] += g;
            if (p.frame !== e.frame) anim[name][0]++;
          }
          prev.set(e.slot, e);
          if (name === 'director') {
            const s = `${e.state}.${e.sub}`;
            if (!dirLog.length || dirLog[dirLog.length - 1][1] !== s) dirLog.push([fc, s]);
          }
        }
      }
      if ((k + 1) % 600 === 0) await shot(`final-${k + 1}`);
    }
    const durs = {};
    for (let j = 1; j + 1 < dirLog.length; j++) (durs[dirLog[j][1]] ??= []).push(((dirLog[j + 1][0] - dirLog[j][0]) >>> 0));
    rec.final = {
      gameFrames: ((lastFc - fc0) >>> 0),
      lag,
      director: { '2.0': stat(durs['2.0'] ?? []), '2.1': stat(durs['2.1'] ?? []) },
      animPerGameFrame: Object.fromEntries(Object.entries(anim).map(([k, [c, gf]]) => [k, gf ? +(c / gf).toFixed(4) : null])),
    };
    // ---- the kill
    const ev = { flag: false, frames: 0 };
    for (let k = 0; k < 5000; k++) {
      if (k % 60 === 0) await toughen(emu);
      const es = await room(emu);
      const body = es.find((e) => e.update === G.body);
      if (body && body.hp > 1 && body.state < 0xe0) await emu.write(body.addr + 0x34, 16, 1);
      const st = emu.lastStatus.aos;
      const ks = [];
      if (!inControl(st)) ks.push(k % 12 < 2 ? 'A' : 'none');
      else {
        if (body && Math.abs(body.x - st.player.x) > 12) ks.push(body.x < st.player.x ? 'LEFT' : 'RIGHT');
        if (k % 40 < 10) ks.push('A');
        if (k % 6 < 3) ks.push('B');
      }
      await emu.keys(ks.filter((x) => x !== 'none').join('+') || 'none');
      must(await emu.run(1), 'kill');
      ev.frames = k;
      if ((await emu.read(BOSSFLAGS, 16)) & 1) {
        ev.flag = true;
        break;
      }
    }
    await emu.keys('none');
    await shot('defeat');
    rec.kill = ev;
  } catch (e) {
    rec.error = e.stack || String(e);
  } finally {
    const r = await emu.close().catch(() => null);
    rec.watchdog = r?.result ?? null;
  }
  return rec;
}

const A = await runOne(path.resolve(args.a), 'nospeed');
const B = await runOne(path.resolve(args.b), 'final', path.join(out, 'fight-start.state'));
fs.rmSync(path.join(out, 'fight-start.state'), { force: true });
writeJson(path.join(out, `kaizo-${args.tag ?? 'x'}-traces.json`), { a: A.trace, b: B.trace });
let div = null;
const n = Math.min(A.trace.length, B.trace.length);
for (let k = 0; k < n; k++) if (A.trace[k] !== B.trace[k]) {
  div = { frame: k, a: A.trace[k], b: B.trace[k] };
  break;
}
const res = {
  tag: args.tag,
  marks: { nospeed: A.marks, final: B.marks },
  traceLen: [A.trace.length, B.trace.length],
  firstDivergence: div,
  identicalBeforeFinal: div === null || (div.frame >= Math.min(A.marks.final ?? 0, B.marks.final ?? 0)),
  final: { nospeed: A.final, final: B.final },
  ratios: A.final && B.final ? {
    director20: +(A.final.director['2.0'].mean / B.final.director['2.0'].mean).toFixed(3),
    director21: +(A.final.director['2.1'].mean / B.final.director['2.1'].mean).toFixed(3),
    ...Object.fromEntries(Object.keys(A.final.animPerGameFrame).map((k) => [`anim_${k}`, A.final.animPerGameFrame[k] ? +(B.final.animPerGameFrame[k] / A.final.animPerGameFrame[k]).toFixed(3) : null])),
  } : null,
  kill: { nospeed: A.kill, final: B.kill },
  errors: [A.error, B.error].filter(Boolean),
  watchdog: [A.watchdog, B.watchdog],
};
const shots = [...A.shots, ...B.shots].filter((f) => fs.existsSync(f));
if (shots.length) montage(path.join(out, `kaizo-${args.tag ?? 'x'}-montage.png`), shots, 6);
writeJson(path.join(out, `kaizo-${args.tag ?? 'x'}.json`), res);
console.log(JSON.stringify(res, null, 0).slice(0, 5000));
