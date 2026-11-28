#!/usr/bin/env node
// tools/verify/pt1/speed-verify.mjs - independent emulator checks of the regular-enemy speed rolls:
//   build    sp-base (gym), sp-allplus (125 %), sp-allminus (50 %), through the project's code
//   tiers    room 0:6 (Skeletons), 1800 frames idle per ROM (base, allplus, allminus and class-table patched copies
//            for 115 / 120 / 75 / 65 / 55 %): per GAME frame the Skeleton body parts' path length AND their
//            animation-frame changes (+0x65), ratio to base
//   bosses   every gym target, 900 frames of the bot, base vs allplus vs allminus: the boss entities' animation-frame
//            changes and state changes per game frame (ratio to base must be ~1: bosses are never rolled)
//   names    hit a Skeleton in 0:6 and screenshot the name popup (+Sp / -Sp, no arrows)
//   node tools/verify/pt1/speed-verify.mjs --dir <dir> --part build|tiers|bosses|names [--rom name ...]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu, AOS } from '../../emu/run.mjs';
import { newGameToControl, roomPointer, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { buildSpeedRoms } from '../../emu/scripts/enemySpeed-lib.mjs';
import { GYM_TARGETS, chaseAndHit, enterBossRoom, gymTo, mailbox, montage, must, parseArgs, readMeta, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { FC, room, scratchDir, writeJson } from './pt1-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const dir = scratchDir(args.dir);
const part = args.part;
const SKEL_PARTS = [0x080c4149, 0x080c43c5];
const ENEMY_IDS = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45, headhunter: 0x6a, julius: 0x6e, death: 0x6b, legion: 0x6c, balore: 0x6d, graham: 0x6f, chaos: 0x70, chaosCore: 0x70 };

async function teleportCam(emu, sector, rm, camX, camY, sx, sy) {
  const rp = await roomPointer(emu, sector, rm);
  await emu.write(0x020003f8, 32, rp);
  await emu.write(0x020003fc, 32, ((camX & 0xffff) | ((camY & 0xffff) << 16)) >>> 0);
  await emu.write(0x02000400, 32, ((sx & 0xffff) | ((sy & 0xffff) << 16)) >>> 0);
  await emu.write(AOS.menuState, 8, 8);
  must(await emu.until(AOS.room, 32, '==', rp, 600), 'teleport');
  return (await waitForControl(emu, { maxFrames: 900, stableFrames: 30 })).status.aos;
}

function patchVariant(src, dst, cls) {
  const meta = JSON.parse(fs.readFileSync(src.replace(/\.gba$/, '.json'), 'utf8'));
  const buf = fs.readFileSync(src);
  const at = parseInt(meta.spdConfig, 16) - 0x08000000 + 0x18;
  let n = 0;
  for (let id = 0; id < 113; id++) if (buf[at + id]) {
    buf[at + id] = cls;
    n++;
  }
  fs.writeFileSync(dst, buf);
  fs.writeFileSync(dst.replace(/\.gba$/, '.json'), JSON.stringify({ ...meta, patchedClass: cls, patchedTypes: n }));
}

const out = {};
if (part === 'build') {
  const r = await buildSpeedRoms(process.env.AOS_ROM, dir, [
    { name: 'sp-base', base: 'vanilla', settings: {} },
    { name: 'sp-allplus', base: 'vanilla', settings: { profile: 'allplus' } },
    { name: 'sp-allminus', base: 'vanilla', settings: { profile: 'allminus' } },
  ]);
  console.log(r.map((m) => `${m.name} ${m.crc32} ${m.spdConfig}`).join('\n'));
} else if (part === 'tiers') {
  const runs = [
    ['sp-base', null],
    ['sp-allplus', null],
    ['sp-allminus', null],
    ['t115', 0x03],
    ['t120', 0x04],
    ['t75', 0x85],
    ['t65', 0x87],
    ['t55', 0x89],
  ];
  const res = {};
  for (const [name, cls] of runs) {
    let file = path.join(dir, `${name}.gba`);
    if (cls !== null) patchVariant(path.join(dir, 'sp-allplus.gba'), file, cls);
    const emu = await AosEmu.start({ rom: file, outDir: path.join(dir, 'tiers') });
    try {
      await newGameToControl(emu);
      await mailbox(emu, 'god', { arg0: 1 });
      await teleportCam(emu, 0, 6, 136, 48, 120, 120);
      must(await emu.run(30), 'settle');
      const fc0 = await emu.read(FC, 32);
      const prev = new Map();
      let path16 = 0;
      let frameChanges = 0;
      let partFrames = 0;
      for (let i = 0; i < 1800; i++) {
        must(await emu.run(1), 'run');
        const es = (await room(emu)).filter((e) => SKEL_PARTS.includes(e.update));
        // x/y here are the entity's whole-pixel screen position; also read 16.16 room position for the path
        for (const e of es) {
          const k = `${e.slot}:${e.update}`;
          const raw = await emu.readBytes(e.addr + 0x40, 8);
          const pos = { x: raw.readInt32LE(0), y: raw.readInt32LE(4), f: e.frame };
          const p = prev.get(k);
          if (p) {
            const d = Math.abs(pos.x - p.x) + Math.abs(pos.y - p.y);
            if (d < 16 << 16) path16 += d;
            if (pos.f !== p.f) frameChanges++;
            partFrames++;
          }
          prev.set(k, pos);
        }
        for (const k of [...prev.keys()]) if (!es.some((e) => `${e.slot}:${e.update}` === k)) prev.delete(k);
        if (i === 900) await emu.screenshot(`tiers-${name}.png`);
      }
      const gf = ((await emu.read(FC, 32)) - fc0) >>> 0;
      res[name] = { cls, gameFrames: gf, partFrames, pathPerPartFrame: +(path16 / partFrames / 65536).toFixed(4), frameChangesPerPartFrame: +(frameChanges / partFrames).toFixed(4) };
    } catch (e) {
      res[name] = { error: e.message };
    } finally {
      const rp = await emu.close().catch(() => null);
      res[name].watchdog = rp?.result;
      if (cls !== null) {
        fs.rmSync(file, { force: true });
        fs.rmSync(file.replace(/\.gba$/, '.json'), { force: true });
      }
    }
    console.log(name, JSON.stringify(res[name]));
  }
  const b = res['sp-base'];
  for (const [k, v] of Object.entries(res)) if (v.pathPerPartFrame && b.pathPerPartFrame) {
    v.pathRatio = +(v.pathPerPartFrame / b.pathPerPartFrame).toFixed(3);
    v.animRatio = +(v.frameChangesPerPartFrame / b.frameChangesPerPartFrame).toFixed(3);
  }
  out.tiers = res;
} else if (part === 'bosses') {
  const roms = [].concat(args.rom ?? ['sp-base', 'sp-allplus', 'sp-allminus']);
  const targets = args.targets ? String(args.targets).split(',') : GYM_TARGETS;
  const res = {};
  for (const name of roms) {
    const file = path.join(dir, `${name}.gba`);
    const meta = readMeta(file);
    const emu = await AosEmu.start({ rom: file, outDir: path.join(dir, 'bosses') });
    res[name] = {};
    try {
      await newGameToControl(emu);
      await emu.saveState(`${name}-ng.state`);
      for (const t of targets) {
        try {
          await emu.loadState(`${name}-ng.state`);
          await emu.clearFail();
          const a = await gymTo(emu, { target: t, tier: 'late', meta });
          const dirn = await enterBossRoom(emu, a.target);
          const id = ENEMY_IDS[t];
          const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === id && e.hp > 0) && st.inputLock === 0, { dir: dirn, maxFrames: 6000 });
          if (!w.ok) throw new Error('no fight');
          const fc0 = await emu.read(FC, 32);
          const prev = new Map();
          let changes = 0;
          let stateChanges = 0;
          let bossFrames = 0;
          await chaseAndHit(emu, {
            pick: (es) => es.find((e) => e.id === id && e.hp > 0) ?? null,
            maxFrames: 900,
            step: 1,
            done: async (es) => {
              for (const e of es) if (e.id === id && e.hp > 0 && e.hp < 400) await emu.write(e.addr + 0x34, 16, 2000);
              return false;
            },
            onStep: async () => {
              const es = (await room(emu)).filter((e) => e.id === id);
              for (const e of es) {
                const p = prev.get(e.slot);
                if (p && p.update === e.update) {
                  bossFrames++;
                  if (p.frame !== e.frame) changes++;
                  if (p.state !== e.state) stateChanges++;
                }
                prev.set(e.slot, e);
              }
            },
          });
          const gf = ((await emu.read(FC, 32)) - fc0) >>> 0;
          const spd = await emu.readBytes(0x0203f300, 0x24);
          res[name][t] = { gameFrames: gf, bossFrames, animPerBossFrame: +(changes / Math.max(1, bossFrames)).toFixed(4), statesPerBossFrame: +(stateChanges / Math.max(1, bossFrames)).toFixed(4), modBossExtra: spd.readUInt16LE(0x1c), modBossSkip: spd.readUInt16LE(0x1e) };
          await emu.screenshot(`${name}-${t}.png`);
        } catch (e) {
          res[name][t] = { error: e.message };
        }
        console.log(name, t, JSON.stringify(res[name][t]));
      }
    } finally {
      const rp = await emu.close().catch(() => null);
      res[name].watchdog = rp?.result;
      fs.rmSync(path.join(dir, 'bosses', `${name}-ng.state`), { force: true });
    }
  }
  out.bosses = res;
} else if (part === 'names') {
  // hit Skeletons in 0:6 until a name popup shows; screenshot it
  const roms = [].concat(args.rom ?? ['sp-allplus', 'sp-allminus']);
  const shots = [];
  for (const name of roms) {
    const file = path.isAbsolute(name) ? name : path.join(dir, `${name}.gba`);
    const emu = await AosEmu.start({ rom: file, outDir: path.join(dir, 'names') });
    try {
      await newGameToControl(emu);
      await mailbox(emu, 'god', { arg0: 1 }).catch(() => null);
      const sector = Number(args.sector ?? 0);
      const rm = Number(args.room ?? 6);
      await teleportCam(emu, sector, rm, Number(args.camx ?? 136), Number(args.camy ?? 48), 120, 120);
      await toughen(emu);
      // pull one regular enemy next to Soma and hit it (the name popup shows on a hit)
      const seen = [];
      for (let round = 0; round < 6; round++) {
        const es = (await room(emu)).filter((e) => e.hp > 0 && e.id > 0 && e.id < 0x70 && !seen.includes(e.slot));
        const t = es[0];
        if (!t) break;
        seen.push(t.slot);
        const st = emu.lastStatus.aos;
        for (let f = 0; f < 40; f++) {
          await emu.write(t.addr + 0x42, 16, (st.player.x + 26) & 0xffff);
          await emu.write(t.addr + 0x46, 16, (st.player.y - 8) & 0xffff);
          await emu.keys(f % 10 < 3 ? 'B' : 'none');
          must(await emu.run(1), 'hit');
        }
        await emu.keys('none');
        must(await emu.run(10), 'popup');
        const fn = `${path.basename(file, '.gba')}-${round}-id${t.id.toString(16)}.png`;
        await emu.screenshot(fn);
        shots.push(path.join(dir, 'names', fn));
        must(await emu.run(100), 'clear');
      }
    } catch (e) {
      out[name] = { error: e.message };
    } finally {
      await emu.close().catch(() => null);
    }
  }
  if (shots.length) montage(path.join(dir, 'names', `names-montage-${Date.now()}.png`), shots.filter((f) => fs.existsSync(f)), 5);
  out.names = shots;
}
writeJson(path.join(dir, `speed-${part}${args.tag ? '-' + args.tag : ''}.json`), out);
console.log(JSON.stringify(out).slice(0, 5000));
