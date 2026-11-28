#!/usr/bin/env node
// tools/emu/scripts/doubleBaloreTogether-dedupe.mjs - frame-locked A/B check of the OBJ pass's exact-duplicate rule of
// "Double Balore (stacked)" (DBTOR_DEDUPE; docs/re/diamond/double-balore.md 14), window-free (tools/emu).
//
// Two scratch ROMs of one base that differ only in the option block's OBJ rules (doubleBaloreTogether-roms.mjs):
//   A  the rules with the duplicate rule (e.g. objr17 = off-view cull + duplicates, or std = every rule)
//   B  the same rules without it (objr1, or objr15)
// run side by side from one savestate (smoke --keep-states: <rom>-s0.state, both idle in phase 1) with the same scripted
// input (no reading of either game to pick keys). The two games stay identical until a frame where only one of them
// lags (A does a little more work), so the run is cut into windows: at the start of each window B loads A's savestate
// (the same machine; only the ROM's option byte differs) and the two then run in step. Each frame while in step (frame
// counter and every room entity byte equal):
//   * OAM(A) must equal OAM(B) with exactly the entries the JS model of the rule (smoke oamDuplicates) finds in OAM(B)
//     disabled, byte for byte (1 KiB): the ROM code merges nothing else and misses nothing (phase 1, where the pass is
//     the rule alone, and phase 2 while B's frame needs nothing else left out: with the rule, A's lines have room that
//     B's lack, so the later steps of the pass may decide differently there - those frames are counted, not compared);
//   * where B's OAM fits the per-scanline budget (mGBA's model: B loses no scanline), the two screens must be pixel for
//     pixel the same (screenshots every --shot-every frames): merging changes nothing on screen;
//   * the duplicates are counted by kind (face sprites, fists / arms, flares).
// --phase 2: both set to 1900 HP first (A alone), until both are in phase 2; HP held in a band (--hp lo|hi).
//
//   node tools/emu/scripts/doubleBaloreTogether-dedupe.mjs --rom <A.gba> --control <B.gba> --state <s0.state> --out <dir>
//        [--frames 1800] [--window 240] [--phase 1|2] [--hp hi|lo] [--shot-every 30] [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { must, parseArgs, safeOutDir, toughen } from './juliusTwin-lib.mjs';
import { readPng } from './chaosDvd-lib.mjs';
import { DBT, DBT_OBJ, oamDuplicates, oamLoss, oamWithout, readDbtOptions } from './doubleBaloreTogether-smoke.mjs';

const ROOM_SLOT0 = 0x020012d0;
const ROOM_BYTES = 0x2e * 0x84;

/** The same keys for both games, from the frame number alone: walk under the face and back, attacking, jumping. */
export function scriptedKeys(n) {
  const t = n % 240;
  const dir = t < 60 ? 'RIGHT' : t < 120 ? null : t < 180 ? 'LEFT' : null;
  const k = [dir, n % 14 < 3 ? 'B' : null, n % 96 >= 70 && n % 96 < 80 ? 'A' : null].filter(Boolean);
  return k.length ? k.join('+') : 'none';
}

async function bodiesOf(emu) {
  const out = [];
  const b = await emu.readBytes(ROOM_SLOT0, ROOM_BYTES);
  for (let i = 0; i < 0x2e; i++) if (b.readUInt32LE(i * 0x84) === DBT.update) out.push({ addr: ROOM_SLOT0 + i * 0x84, state: b[i * 0x84 + 0x0a], hp: b.readInt16LE(i * 0x84 + 0x34) });
  return out;
}

/** HP of every Balore of `emus` (read from the first) kept inside [lo, hi]. */
async function holdHp(emus, lo, hi) {
  for (const b of await bodiesOf(emus[0])) {
    if (b.state === DBT.dying) continue;
    const v = b.hp < lo ? Math.min(lo + 200, hi) : b.hp > hi ? hi : null;
    if (v !== null) for (const e of emus) await e.write(b.addr + 0x34, 16, v);
  }
}

export async function runDedupeAB(opts) {
  const outDir = safeOutDir(opts.out);
  const oA = readDbtOptions(opts.rom);
  const oB = readDbtOptions(opts.control);
  if (!(oA.objRules & 0x10) || oB.objRules & 0x10 || (oA.objRules & ~0x10) !== oB.objRules) throw new Error(`A must be B's rules plus the duplicate rule (A ${oA.objRules}, B ${oB.objRules})`);
  const frames = Number(opts.frames ?? 1800);
  const win = Number(opts.window ?? 240);
  const phase = Number(opts.phase ?? 1);
  const band = opts.hp === 'lo' ? [300, 999] : phase === 2 ? [1200, 1999] : [2100, 3900];
  const shotEvery = Number(opts['shot-every'] ?? 30);
  const A = await AosEmu.start({ rom: path.resolve(opts.rom), outDir: path.join(outDir, 'a') });
  const B = await AosEmu.start({ rom: path.resolve(opts.control), outDir: path.join(outDir, 'b') });
  const sync = path.join(outDir, 'a', 'ab-sync.state');
  const rep = {
    rom: opts.rom, control: opts.control, rulesA: oA.objRules, rulesB: oB.objRules, phase, band, frames, window: win,
    windows: 0, inStep: 0, lagSplits: 0, compared: 0, oamEqual: 0, notComparable: 0, oamDiffer: [],
    dups: { face: 0, fist: 0, flare: 0, other: 0 }, framesWithDups: 0, mergedByRom: 0,
    shots: { compared: 0, identical: 0, differ: [], skippedOver: 0 }, bOverFrames: 0,
  };
  try {
    await A.loadState(path.resolve(opts.state));
    await A.clearFail();
    await toughen(A);
    if (phase === 2) {
      for (const b of await bodiesOf(A)) await A.write(b.addr + 0x34, 16, 1900);
      for (let n = 0; n < 1800; n += 2) {
        if ((await bodiesOf(A)).every((b) => b.state === DBT.phase2)) break;
        await holdHp([A], band[0], band[1]);
        await A.keys(scriptedKeys(n));
        must(await A.run(2), 'into phase 2');
      }
    }
    let n = 0;
    while (n < frames) {
      // a new window: B becomes A's machine (A's savestate), then both run in step
      await A.keys('none');
      await A.saveState(sync);
      await B.loadState(sync);
      rep.windows++;
      let prevOver = true;
      for (let k = 0; k < win && n < frames; k++, n++) {
        await holdHp([A, B], band[0], band[1]);
        const keys = scriptedKeys(n);
        await Promise.all([A.keys(keys), B.keys(keys)]);
        await Promise.all([A.run(1), B.run(1)]).then((r) => r.forEach((x) => must(x, 'ab')));
        const [fa, fb] = await Promise.all([A.read(DBT.frameCounter, 32), B.read(DBT.frameCounter, 32)]);
        const [ea, eb] = await Promise.all([A.readBytes(ROOM_SLOT0, ROOM_BYTES), B.readBytes(ROOM_SLOT0, ROOM_BYTES)]);
        if (fa !== fb || !ea.equals(eb)) {
          rep.lagSplits++;
          n++;
          break;
        }
        rep.inStep++;
        const [oamA, oamB] = await Promise.all([A.readBytes(0x07000000, 1024), B.readBytes(0x07000000, 1024)]);
        const ptrs = await B.readBytes(0x020003e0, 16);
        const rows = await B.readBytes(0x020003f0, 4);
        const ai = [0, 1, 2, 3].find((i) => ptrs.readUInt32LE(i * 4) === oB.palette && rows[i] === DBT.attackRow);
        const atk = ai === undefined ? 0 : 0x0a + ai;
        const dups = oamDuplicates(oamB, atk);
        const merged = (await A.readBytes(DBT_OBJ.ram + 3, 1))[0];
        rep.mergedByRom += merged;
        if (dups.length) rep.framesWithDups++;
        for (const d of dups) {
          const a0 = oamB.readUInt16LE(d.i * 8);
          const pal = oamB.readUInt16LE(d.i * 8 + 4) >> 12;
          rep.dups[!((a0 >> 8) & 1) ? 'face' : pal === atk ? 'flare' : pal >= 10 && pal <= 13 ? 'fist' : 'other']++;
        }
        const over = oamLoss(oamB, await B.read(0x04000000, 16), { atk, body: 0x0a }).mgba.over;
        if (over) rep.bOverFrames++;
        // phase 2 with the shedding rules: B's pass may leave out particles / flares, or turn the flames round, where A's
        // lines have room (A objr17 / B objr1 have none of them: every frame compared)
        const shedB = (await B.readBytes(DBT_OBJ.ram + 0x0a, 4)).readUInt32LE(0);
        const model = oamWithout(oamB, dups.map((d) => d.i));
        if (phase === 2 && over && oB.objRules & 0x0e) rep.notComparable++;
        else {
          rep.compared++;
          if (model.equals(oamA)) rep.oamEqual++;
          else if (rep.oamDiffer.length < 8) {
            const diff = [];
            for (let i = 0; i < 128; i++) if (!model.subarray(i * 8, i * 8 + 6).equals(oamA.subarray(i * 8, i * 8 + 6))) diff.push(i);
            rep.oamDiffer.push({ n, entries: diff.slice(0, 8), shedB });
          }
        }
        if (n % shotEvery === 0) {
          if (over || prevOver) rep.shots.skippedOver++;
          else {
            const fa2 = path.join(outDir, 'a', `ab-${n}.png`);
            const fb2 = path.join(outDir, 'b', `ab-${n}.png`);
            await Promise.all([A.screenshot(fa2), B.screenshot(fb2)]);
            rep.shots.compared++;
            if (readPng(fa2).px.equals(readPng(fb2).px)) rep.shots.identical++;
            else if (rep.shots.differ.length < 6) rep.shots.differ.push(n);
            if (rep.shots.compared > 3) {
              fs.rmSync(fa2, { force: true });
              fs.rmSync(fb2, { force: true });
            }
          }
        }
        prevOver = over;
      }
    }
    await Promise.all([A.keys('none'), B.keys('none')]);
    const [ra, rb] = await Promise.all([A.report(), B.report()]);
    rep.watchdog = { a: ra.fail ?? null, b: rb.fail ?? null };
  } finally {
    rep.emulator = { a: await A.close(), b: await B.close() };
    fs.rmSync(sync, { force: true });
    for (const d of ['a', 'b']) for (const f of fs.existsSync(path.join(outDir, d)) ? fs.readdirSync(path.join(outDir, d)) : []) if (/\.(state|raw)$/.test(f)) fs.rmSync(path.join(outDir, d, f), { force: true });
  }
  rep.checks = {
    inStepMostly: rep.inStep >= frames * 0.8,
    oamIsModelOfControl: rep.compared > 0 && rep.oamEqual === rep.compared,
    screensIdenticalWhereControlFits: rep.shots.compared > 0 && rep.shots.identical === rep.shots.compared,
    mergedSomething: rep.framesWithDups > 0 && rep.mergedByRom > 0,
    noWatchdogEvent: !rep.watchdog?.a && !rep.watchdog?.b,
  };
  rep.pass = Object.values(rep.checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.rom || !args.control || !args.state || !args.out) {
    console.error('usage: doubleBaloreTogether-dedupe.mjs --rom <A> --control <B> --state <s0.state> --out <dir> [--frames N] [--window W] [--phase 1|2] [--hp hi|lo]');
    process.exitCode = 1;
  } else {
    runDedupeAB(args).then(
      (r) => {
        if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(r, null, 1));
        const { emulator, ...short } = r;
        console.log(JSON.stringify(short));
        process.exitCode = r.pass ? 0 : 2;
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
