#!/usr/bin/env node
// tools/emu/scripts/roomEffects-survey.mjs - per-boss timing survey for the DiamondSoul room effects in the
// window-free emulator: for every gym target of a room-effect test ROM, the frames of the door walk-in, the intro,
// the fight start, the first frame the effect runs, the boss entities (enemy id, HP) during the fight, and - with
// --kill - what happens at the kill (killing blow, fight bit, BossFlags, the effect stopping). Writes one JSON file.
//
//   node tools/emu/scripts/roomEffects-survey.mjs --rom <test.gba> [--meta <test.json>] [--out <dir>] [--targets a,b]
//        [--fight-frames 400] [--kill] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { GYM_TARGETS, mailbox } from './gym-matrix.mjs';
import { BCG, ENEMY_IDS, FLAG_BITS, entitiesOf, enterFight, gymTo, hex, killBoss, step } from './roomEffects-lib.mjs';

export async function runSurvey(opts) {
  const rom = path.resolve(opts.rom);
  const meta = JSON.parse(fs.readFileSync(opts.meta ? path.resolve(opts.meta) : rom.replace(/\.gba$/i, '.json'), 'utf8'));
  const name = path.basename(rom, '.gba');
  const outDir = path.resolve(opts.out || path.join(path.dirname(rom), `${name}-survey`));
  fs.mkdirSync(outDir, { recursive: true });
  const wanted = opts.targets ? String(opts.targets).split(',') : GYM_TARGETS;
  const fightFrames = Number(opts['fight-frames'] ?? 400);
  const emu = await AosEmu.start({ rom, outDir });
  const report = { rom, crc32: emu.ready.crc32, targets: [] };
  try {
    await newGameToControl(emu);
    const state = `${name}-control.state`;
    await emu.saveState(state);
    for (const id of wanted) {
      const rec = { id };
      report.targets.push(rec);
      try {
        const g = await gymTo(emu, state, id, meta);
        rec.antechamber = g.target.room;
        rec.bossRoom = g.target.bossRoom;
        const ev = { firstInRoom: null, firstFight: null, firstEligible: null, firstActive: null, armedAtFirstActive: null, forcedFrames: 0, activeBeforeFight: 0, maxMenu3: 0 };
        let n = 0;
        const onSample = (s, phase) => {
          n++;
          if (phase === 'enter' && ev.firstInRoom === null) ev.firstInRoom = n;
          if (s.ds.gates & BCG.forced) ev.forcedFrames++;
          if (s.fight && ev.firstFight === null) ev.firstFight = n;
          if (s.ds.gates & BCG.eligible && ev.firstEligible === null) ev.firstEligible = n;
          if (s.ds.rm.active && ev.firstActive === null) {
            ev.firstActive = n;
            ev.armedAtFirstActive = s.ds.armed;
          }
          if (s.ds.rm.active && !s.fight) ev.activeBeforeFight++;
        };
        const f = await enterFight(emu, g, id, { onSample });
        rec.enter = { ...f, sample: undefined, live: f.live, events: { ...ev } };
        if (!f.fight) {
          rec.error = 'fight did not start';
          continue;
        }
        await emu.screenshot(`${name}-${id}-fight.png`);
        const ents = [];
        let curBossOk = 0;
        let downFrames = 0;
        for (let i = 0; i < fightFrames; i++) {
          const s = await step(emu, 'none', { slots: i % 10 === 0 });
          onSample(s, 'fight');
          if (s.ds.rm.down) downFrames++;
          if (s.slots) {
            const e = entitiesOf(s.slots, ENEMY_IDS[id]);
            ents.push({ i, curBoss: hex(s.ds.curBoss), ents: e.map((x) => `${hex(x.slot, 2)}:${hex(x.update)} s${x.state} hp${x.hp}`) });
            if (e.some((x) => x.addr === s.ds.curBoss)) curBossOk++;
          }
        }
        rec.fight = { events: ev, downFrames, curBossMatches: curBossOk, samples: ents.filter((_, k) => k % 8 === 0) };
        await emu.screenshot(`${name}-${id}-fighting.png`);
        if (opts.kill) rec.kill = await killBoss(emu, id, { flagBit: FLAG_BITS[id] });
      } catch (e) {
        rec.error = e.message;
      }
    }
  } finally {
    report.emulator = await emu.close();
  }
  return report;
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
  runSurvey(args).then(
    (r) => {
      if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
      for (const t of r.targets) console.log(JSON.stringify({ id: t.id, error: t.error, enter: t.enter?.events, fightStartFrames: t.enter?.frames, live: t.enter?.live?.map((e) => `${e.slot}:${e.hp}`), downFrames: t.fight?.downFrames, curBossMatches: t.fight?.curBossMatches, kill: t.kill && { ...t.kill, trace: undefined } }));
      console.log(JSON.stringify({ emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots } }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}

export { mailbox };
