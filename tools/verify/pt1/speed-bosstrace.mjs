#!/usr/bin/env node
// tools/verify/pt1/speed-bosstrace.mjs - "bosses are never rolled", trace-exact: for each gym target, the fight start is
// reached on the base ROM and saved; the same machine state is loaded on each speed ROM (they differ only in the
// DiamondSoul block) and driven with identical frame-indexed inputs for N frames; every frame the boss entities
// (state, sub, anim frame, x, y, HP) and Soma are traced. Identical traces = the boss ran exactly as without the mod.
//   node tools/verify/pt1/speed-bosstrace.mjs --dir <dir> --base sp-base --rom sp-allplus --rom sp-allminus [--frames 900]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { GYM_TARGETS, enterBossRoom, gymTo, must, parseArgs, readMeta, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { FC, room, scratchDir, writeJson } from './pt1-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const dir = scratchDir(args.dir);
const N = Number(args.frames ?? 900);
const IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };
const roms = [].concat(args.rom ?? []);
const targets = args.targets ? String(args.targets).split(',') : GYM_TARGETS;
const work = scratchDir(path.join(dir, 'bosstrace'));
const keysAt = (k) => [k % 90 < 8 ? 'A' : null, k % 14 < 3 ? 'B' : null, k % 240 < 60 ? 'LEFT' : k % 240 >= 120 && k % 240 < 180 ? 'RIGHT' : null].filter(Boolean).join('+') || 'none';

async function trace(emu, id) {
  const tr = [];
  const fc0 = await emu.read(FC, 32);
  for (let k = 0; k < N; k++) {
    if (k % 60 === 0) await toughen(emu);
    await emu.keys(keysAt(k));
    must(await emu.run(1), 'run');
    const es = (await room(emu)).filter((e) => e.id === id);
    const st = emu.lastStatus.aos;
    tr.push(`${es.map((e) => `${e.slot}:${e.state}.${e.sub}.${e.frame},${e.x},${e.y},${e.hp}`).join(';')}|${st.player.x},${st.player.y}|${((await emu.read(FC, 32)) - fc0) >>> 0}`);
  }
  return tr;
}

const res = {};
const baseFile = path.join(dir, `${args.base ?? 'sp-base'}.gba`);
const meta = readMeta(baseFile);
const emu = await AosEmu.start({ rom: baseFile, outDir: work });
const states = {};
try {
  await newGameToControl(emu);
  await emu.saveState('ng.state');
  for (const t of targets) {
    try {
      await emu.loadState('ng.state');
      await emu.clearFail();
      const a = await gymTo(emu, { target: t, tier: 'late', meta });
      const d = await enterBossRoom(emu, a.target);
      const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === IDS[t] && e.hp > 0) && st.inputLock === 0, { dir: d, maxFrames: 6000 });
      if (!w.ok) throw new Error('no fight');
      await emu.saveState(`${t}.state`);
      states[t] = path.join(work, `${t}.state`);
      res[t] = { base: await trace(emu, IDS[t]) };
    } catch (e) {
      res[t] = { error: e.message };
    }
  }
} finally {
  await emu.close().catch(() => null);
}
for (const r of roms) {
  const e2 = await AosEmu.start({ rom: path.join(dir, `${r}.gba`), outDir: work });
  try {
    for (const t of targets) {
      if (!states[t]) continue;
      await e2.loadState(states[t]);
      await e2.clearFail();
      const tr = await trace(e2, IDS[t]);
      const b = res[t].base;
      let div = null;
      for (let k = 0; k < Math.min(b.length, tr.length); k++) if (b[k] !== tr[k]) {
        div = { frame: k, base: b[k].slice(0, 200), rom: tr[k].slice(0, 200) };
        break;
      }
      res[t][r] = { identical: div === null, firstDivergence: div };
    }
  } finally {
    await e2.close().catch(() => null);
  }
}
for (const t of Object.keys(res)) delete res[t].base;
for (const f of fs.readdirSync(work)) if (f.endsWith('.state') || f.startsWith('.converted')) fs.rmSync(path.join(work, f), { force: true });
writeJson(path.join(dir, 'speed-bosstrace.json'), res);
console.log(JSON.stringify(res, null, 1).slice(0, 6000));
