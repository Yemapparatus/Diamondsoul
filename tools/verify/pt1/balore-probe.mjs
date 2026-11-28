#!/usr/bin/env node
// tools/verify/pt1/balore-probe.mjs - follow-up probes on a Balore verification run's savestates:
//   dups     phase 1: which sprites form the exact-duplicate pairs left in OAM, and which sprites lose lines
//   flames   phase 2 lo band: floor flames born, counted with a per-entity birth signature (every frame, room +
//            particle slots), vs the module-independent lone count
//   node tools/verify/pt1/balore-probe.mjs --rom <bl-*.gba> --state <p1.state|p2.state> --out <dir> --plan dups|flames
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { chaseAndHit, parseArgs, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { ESZ, FC, NPART, NROOM, PART0, ROOM0, decodeOam, oamLines, scratchDir, writeJson } from './pt1-lib.mjs';

const B = { body: 0x080b5dc1, flame: 0x080b5225, sweep: 0x080b53f9, id: 0x6d };
const args = parseArgs(process.argv.slice(2));
const out = scratchDir(args.out);
const emu = await AosEmu.start({ rom: path.resolve(args.rom), outDir: out });
const rep = { plan: args.plan, rom: path.basename(args.rom) };
try {
  await emu.loadState(path.resolve(args.state));
  await emu.clearFail();
  await toughen(emu);
  const bodies = (es) => es.filter((e) => e.update === B.body && e.id === B.id);
  if (args.plan === 'dups') {
    const kinds = {};
    const lostKinds = {};
    let samples = 0;
    let dupSamples = 0;
    const examples = [];
    await chaseAndHit(emu, {
      pick: (es) => bodies(es)[0] ?? null,
      maxFrames: Number(args.frames ?? 1800),
      done: async (es, st, n) => {
        for (const b of bodies(es)) if (b.hp < 2100) await emu.write(b.addr + 0x34, 16, 3900);
        if (n % 4) return false;
        samples++;
        const o = decodeOam(await emu.readBytes(0x07000000, 1024));
        const m = oamLines(o);
        const seen = new Map();
        let d = 0;
        for (const e of o) {
          if (e.disabled || !m.lines[e.i]) continue;
          const kind = `${e.affine ? 'aff' : 'reg'}${e.w}x${e.h}p${e.pal}`;
          if (m.lost[e.i]) lostKinds[kind] = (lostKinds[kind] ?? 0) + 1;
          const key = `${e.a0}:${e.a1}:${e.a2}`;
          if (!e.affine && seen.has(key)) {
            d++;
            kinds[kind] = (kinds[kind] ?? 0) + 1;
            if (examples.length < 12) examples.push({ n, a: seen.get(key), b: e.i, kind, x: e.x, y: e.y, tile: e.tile, prio: (e.a2 >> 10) & 3 });
          }
          seen.set(key, e.i);
        }
        if (d) dupSamples++;
        return false;
      },
    });
    Object.assign(rep, { samples, dupSamples, dupKinds: kinds, lostKinds, examples });
  } else if (args.plan === 'worst') {
    // phase 1: screenshots of the frames where face sprites (OBJ palette 10, not affine) lose the most lines
    const hist = {};
    let samples = 0;
    let shots = 0;
    const lostLinesPerSample = [];
    await chaseAndHit(emu, {
      pick: (es) => bodies(es)[0] ?? null,
      maxFrames: Number(args.frames ?? 1800),
      step: 1,
      done: async (es, st, n) => {
        for (const b of bodies(es)) if (b.hp < 2100) await emu.write(b.addr + 0x34, 16, 3900);
        return false;
      },
      onStep: async (es, st, n) => {
        if (n % 4) return;
        samples++;
        const o = decodeOam(await emu.readBytes(0x07000000, 1024));
        const m = oamLines(o);
        let lines = 0;
        for (const e of o) if (!e.disabled && !e.affine && e.pal === 10 && m.lost[e.i]) lines += m.lost[e.i];
        lostLinesPerSample.push(lines);
        const b = lines === 0 ? '0' : lines <= 8 ? '1-8' : lines <= 32 ? '9-32' : lines <= 96 ? '33-96' : '>96';
        hist[b] = (hist[b] ?? 0) + 1;
        if (lines > 48 && shots < 6 && n - (rep.lastShot ?? -999) >= 120) {
          rep.lastShot = n;
          shots++;
          await emu.screenshot('worst-' + n + '-' + lines + '.png');
        }
      },
    });
    Object.assign(rep, { samples, faceLostLineHistogram: hist, meanLostFaceLines: +(lostLinesPerSample.reduce((a, b) => a + b, 0) / samples).toFixed(2) });
  } else if (args.plan === 'flames') {
    // every frame: room + particle slots; a flame is new when its slot was not a flame in the previous frame, or when
    // its +0x0B / +0x0D / position jumped back (re-used slot): signature = first seen (x, y)
    const prev = new Map();
    let births = 0;
    let sweeps = 0;
    const fc0 = await emu.read(FC, 32);
    let frames = 0;
    const life = [];
    const r = await chaseAndHit(emu, {
      pick: (es) => bodies(es)[0] ?? null,
      maxFrames: Number(args.frames ?? 3600),
      step: 1,
      done: async (es) => {
        for (const b of bodies(es)) if (b.hp > 0 && (b.hp < 300 || b.hp > 999)) await emu.write(b.addr + 0x34, 16, 900);
        return false;
      },
      onStep: async () => {
        frames++;
        const scan = async (base, n, tag) => {
          const b = await emu.readBytes(base, n * ESZ);
          for (let i = 0; i < n; i++) {
            const o = i * ESZ;
            const u = b.readUInt32LE(o);
            const key = `${tag}${i}`;
            const p = prev.get(key);
            const sig = { u, x: b.readInt16LE(o + 0x42), y: b.readInt16LE(o + 0x46), st: b[o + 0x0a], sub: b[o + 0x0b], t: b[o + 0x0d], age: 0 };
            if (u === B.flame || u === B.sweep) {
              const isNew = !p || p.u !== u || sig.st < p.st || (sig.st === p.st && sig.sub < p.sub);
              if (isNew) {
                if (u === B.flame) births++;
                else sweeps++;
                sig.age = 0;
                if (p && p.u === u && u === B.flame) life.push(p.age);
              } else sig.age = p.age + 1;
            }
            prev.set(key, sig);
          }
        };
        await scan(ROOM0, NROOM, 'r');
        await scan(PART0, NPART, 'p');
      },
    });
    const gf = ((await emu.read(FC, 32)) - fc0) >>> 0;
    Object.assign(rep, { frames, gameFrames: gf, flameBirths: births, sweepBirths: sweeps, flamesPerBodyPer3600gf: +((births / Number(args.bodies ?? 1)) * (3600 / gf)).toFixed(1), sweepsPerBodyPer3600gf: +((sweeps / Number(args.bodies ?? 1)) * (3600 / gf)).toFixed(1), reusedSlotLifetimes: life.slice(0, 20) });
  }
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  await emu.close().catch(() => null);
  writeJson(path.join(out, `probe-${args.plan}-${path.basename(args.rom, '.gba')}.json`), rep);
  console.log(JSON.stringify(rep).slice(0, 4000));
}
