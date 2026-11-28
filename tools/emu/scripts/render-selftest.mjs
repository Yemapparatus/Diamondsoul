#!/usr/bin/env node
// tools/emu/scripts/render-selftest.mjs - the lazy-rendering self-test (docs/speedup/PLAN.md rank 6). Lazy rendering
// (runner 1.1.0, `config render lazy|off`) skips mGBA's software renderer on frames no screenshot can see. That must
// change nothing but the drawing: this test runs the same state and input three times in fresh runners - render
// always (every frame drawn, the 1.0.0 behaviour), lazy and off - and compares
//   * after every frame-running command: SHA-1 of EWRAM, IWRAM, IO, palette, VRAM and OAM (the frame counter is in
//     EWRAM) in all three modes, and the PNG of the current frame in always and lazy;
//   * at the end: one more frame drawn in every mode, its PNG, and the savestate's core part (0x61000 bytes).
// Scenes: `boot` (power-on, the new-game flow as recorded by aos-flow.mjs, about 4100 frames), `walk` (from control:
// walking, jumping, attacking, about 1250 frames in chunks of 1-400 frames) and `boss` (a sprite-heavy fight: Death in
// the gym of a DiamondSoul test build with every mod, about 1200 frames of a fixed attack pattern).
//
// The result is recorded per runner SHA-256 in tools/emu/render-selftest.json; tools/emu/run.mjs uses lazy rendering
// by default only for a runner whose record passed all three scenes (AOS_EMU_RENDER and AOS_REFERENCE=1 override).
//
//   node tools/emu/run.mjs render-selftest --out <dir> [--boss-rom <all-*.gba>] [--build-boss] [--runner <exe>]
//        [--scenes boot,walk,boss] [--no-record]
//   --build-boss builds all-vanilla.gba into <dir> with diamond-all-roms.mjs (about 10 s). Without a boss ROM the boss
//   scene is skipped (and the record cannot pass). ROMs and states stay in <dir>, which must be outside the project.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu, DEFAULT_RUNNER, RENDER_SELFTEST_FILE, runnerSha256 } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';
import { enterBossRoom, gymTo, readMeta, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const hex = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
const MEM = [['ewram', 0x02000000, 0x40000], ['iwram', 0x03000000, 0x8000], ['io', 0x04000000, 0x400], ['palette', 0x05000000, 0x400], ['vram', 0x06000000, 0x18000], ['oam', 0x07000000, 0x400]];
const STATE_CORE = 0x61000; // sizeof(struct GBASerializedState): the extdata after it holds a creation time
const RUNS_FRAMES = /^(run|frames|press|tap|until|mailbox|step)\b/;
const READ_ONLY = /^(read|readbytes|readmulti|status|echo|report)\b/;
const MODES = ['always', 'lazy', 'off'];

const chunks = (list) => list.flatMap(([k, n]) => [`keys ${k}`, `run ${n}`]);
const WALK = chunks([['RIGHT', 37], ['none', 1], ['LEFT', 3], ['A+RIGHT', 7], ['none', 13], ['RIGHT', 150], ['LEFT', 2], ['B', 1], ['none', 50],
  ['B+LEFT', 9], ['RIGHT', 300], ['A', 4], ['none', 29], ['LEFT', 200], ['RIGHT', 400], ['none', 1], ['DOWN', 5], ['none', 2]]);
const BOSS = chunks(Array.from({ length: 24 }, (_, i) => [
  [i % 2 ? 'RIGHT' : 'LEFT', 9 + (i % 5)], ['B', 3], ['none', 4 + (i % 3)], ['A', 6], ['B+A', 2], ['none', 1], [i % 3 ? 'LEFT' : 'RIGHT', 14], ['B', 1], ['none', 7],
]).flat());

async function memHashes(emu) {
  const r = await emu.cmd(`readmulti ${MEM.map(([, a, n]) => `${hex(a)} ${n}`).join(' ')}`);
  return Object.fromEntries(MEM.map(([k], i) => [k, sha1(Buffer.from(r.regions[i], 'hex'))]));
}

/** Runs the program in one mode; checkpoints after every frame-running command. */
async function runMode({ rom, runner, state, program, mode, dir, tag }) {
  const emu = await AosEmu.start({ rom, runner, outDir: dir, render: mode, sampling: 'legacy' });
  const res = { mode, checkpoints: [], frames: 0 };
  try {
    if (emu.render !== mode) throw new Error(`the runner does not support render ${mode} (runner ${emu.ready.runnerVersion})`);
    if (state) await emu.cmd(`loadstate "${state}"`);
    let n = 0;
    for (const line of program) {
      await emu.cmd(line);
      if (!RUNS_FRAMES.test(line)) continue;
      const cp = { n: n++, mem: await memHashes(emu) };
      if (mode !== 'off') {
        const f = path.join(dir, `${tag}-${mode}-${cp.n}.png`);
        await emu.cmd(`screenshot "${f}"`);
        cp.png = sha1(fs.readFileSync(f));
        fs.rmSync(f, { force: true });
      }
      res.checkpoints.push(cp);
    }
    // one more frame, drawn in every mode (off: switch to lazy for it)
    if (mode === 'off') await emu.cmd('config render lazy');
    await emu.cmd('keys none');
    await emu.cmd('run 1');
    const f = path.join(dir, `${tag}-${mode}-final.png`);
    await emu.cmd(`screenshot "${f}"`);
    res.finalPng = sha1(fs.readFileSync(f));
    fs.rmSync(f, { force: true });
    res.finalMem = await memHashes(emu);
    const sf = path.join(dir, `${tag}-${mode}-final.state`);
    await emu.cmd(`savestate "${sf}"`);
    res.stateCore = sha1(fs.readFileSync(sf).subarray(0, STATE_CORE));
    fs.rmSync(sf, { force: true });
  } finally {
    const rep = await emu.close();
    res.frames = rep?.frames;
    res.render = rep?.render ?? null;
    res.result = rep?.result;
  }
  return res;
}

function compare(scene, runs) {
  const [a, l, o] = MODES.map((m) => runs[m]);
  const problems = [];
  const n = a.checkpoints.length;
  for (const r of [l, o]) if (r.checkpoints.length !== n) problems.push(`${r.mode}: ${r.checkpoints.length} checkpoints, always ${n}`);
  let memCompared = 0;
  let pngCompared = 0;
  for (let i = 0; i < n; i++) {
    for (const r of [l, o]) {
      const c = r.checkpoints[i];
      if (!c) continue;
      for (const [k] of MEM) if (c.mem[k] !== a.checkpoints[i].mem[k]) problems.push(`${scene} checkpoint ${i}: ${k} differs (${r.mode})`);
      memCompared++;
    }
    if (l.checkpoints[i]) {
      if (l.checkpoints[i].png !== a.checkpoints[i].png) problems.push(`${scene} checkpoint ${i}: PNG differs (lazy)`);
      pngCompared++;
    }
  }
  for (const r of [l, o]) {
    if (r.finalPng !== a.finalPng) problems.push(`${scene} final PNG differs (${r.mode})`);
    if (r.stateCore !== a.stateCore) problems.push(`${scene} final savestate differs (${r.mode})`);
    for (const [k] of MEM) if (r.finalMem[k] !== a.finalMem[k]) problems.push(`${scene} final ${k} differs (${r.mode})`);
    if (r.frames !== a.frames) problems.push(`${scene} frames ${r.frames} != ${a.frames} (${r.mode})`);
  }
  for (const r of [a, l, o]) if (r.result !== 'ok') problems.push(`${scene} ${r.mode}: emulator ${r.result}`);
  return {
    scene, pass: problems.length === 0, problems: problems.slice(0, 20), checkpoints: n, memCompared, pngCompared,
    frames: a.frames, skipped: { lazy: l.render?.framesSkipped ?? null, off: o.render?.framesSkipped ?? null },
  };
}

/** A start state at the scene's beginning (null = power-on) and the program. */
async function prepare(scene, { rom, runner, dir }) {
  if (scene === 'boot') {
    // the new-game flow as aos-flow.mjs drives it, recorded once (render always) and replayed as a fixed program
    const emu = await AosEmu.start({ rom, runner, outDir: dir, render: 'always', sampling: 'legacy' });
    try {
      await newGameToControl(emu);
    } finally {
      await emu.close();
    }
    return { rom, state: null, program: emu.transcript.map((t) => t.cmd).filter((c) => !READ_ONLY.test(c) && !/^config render /.test(c)) };
  }
  const emu = await AosEmu.start({ rom, runner, outDir: dir, render: 'always', sampling: 'legacy' });
  const state = path.join(dir, `render-selftest-${scene}.state`);
  try {
    await newGameToControl(emu);
    if (scene === 'boss') {
      const meta = readMeta(rom);
      const a = await gymTo(emu, { target: 'death', tier: 'mid', meta });
      const d = await enterBossRoom(emu, a.target);
      const w = await waitUntil(emu, async (es, st) => st.bossFight && st.inputLock === 0 && es.length >= 2, { dir: d, maxFrames: 6000 });
      if (!w.ok) throw new Error("render-selftest boss: Death's fight did not start");
      await toughen(emu);
    }
    await emu.saveState(state);
  } finally {
    await emu.close();
  }
  return { rom, state, program: scene === 'walk' ? WALK : BOSS };
}

export async function renderSelftest({ out, rom = process.env.AOS_ROM, bossRom = null, runner = DEFAULT_RUNNER, scenes = ['boot', 'walk', 'boss'], record = true }) {
  const dir = safeOutDir(out);
  const t0 = Date.now();
  const results = [];
  for (const scene of scenes) {
    const sceneRom = scene === 'boss' ? bossRom : rom;
    if (!sceneRom) {
      results.push({ scene, pass: false, skipped: true, problems: ['no ROM for this scene (boss: --boss-rom or --build-boss)'] });
      continue;
    }
    const t = Date.now();
    try {
      const prep = await prepare(scene, { rom: sceneRom, runner, dir });
      const runs = {};
      for (const mode of MODES) runs[mode] = await runMode({ rom: sceneRom, runner, state: prep.state, program: prep.program, mode, dir, tag: `rst-${scene}` });
      if (prep.state) fs.rmSync(prep.state, { force: true });
      results.push({ ...compare(scene, runs), seconds: Math.round((Date.now() - t) / 100) / 10 });
    } catch (e) {
      results.push({ scene, pass: false, error: e.message });
    }
  }
  for (const f of fs.readdirSync(dir)) if (/^rst-|^render-selftest-.*\.state$|^\.converted-/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  const sha = runnerSha256(runner);
  const all = ['boot', 'walk', 'boss'].every((s) => results.some((r) => r.scene === s && r.pass));
  const summary = { pass: results.every((r) => r.pass), allScenes: all, runner: path.basename(runner), runnerSha256: sha, scenes: results, seconds: Math.round((Date.now() - t0) / 1000) };
  if (record) {
    let file = { schema: 1, note: 'tools/emu/scripts/render-selftest.mjs results per runner SHA-256; run.mjs renders lazily by default only for a runner whose entry has pass: true (all three scenes)', passes: {} };
    try {
      file = JSON.parse(fs.readFileSync(RENDER_SELFTEST_FILE, 'utf8'));
    } catch {
      /* first record */
    }
    const prev = file.passes[sha];
    // a partial run (fewer scenes) can only take a pass away, never grant one
    const pass = all ? summary.pass : summary.pass ? !!prev?.pass : false;
    file.passes[sha] = {
      runner: path.basename(runner), pass, at: new Date().toISOString(),
      scenes: results.map((r) => ({ scene: r.scene, pass: !!r.pass, checkpoints: r.checkpoints ?? 0, frames: r.frames ?? 0, error: r.error, problems: r.problems?.length ? r.problems.slice(0, 3) : undefined })),
    };
    fs.writeFileSync(RENDER_SELFTEST_FILE, JSON.stringify(file, null, 2) + '\n');
    summary.recorded = { file: path.relative(path.resolve(HERE, '..', '..', '..'), RENDER_SELFTEST_FILE), pass };
  }
  return summary;
}

export async function main(argv = process.argv.slice(2)) {
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const out = opt('--out', process.env.AOS_EMU_OUT);
  if (!out) {
    console.error('usage: node tools/emu/run.mjs render-selftest --out <dir> [--boss-rom <all-*.gba> | --build-boss] [--scenes boot,walk,boss] [--runner <exe>] [--no-record]');
    return 1;
  }
  let bossRom = opt('--boss-rom', null);
  if (!bossRom && argv.includes('--build-boss')) {
    const dir = safeOutDir(out);
    const r = spawnSync(process.execPath, [path.join(HERE, 'diamond-all-roms.mjs'), '--out', dir, '--build', 'vanilla'], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
    if (r.status !== 0) {
      console.error('diamond-all-roms.mjs failed');
      return 1;
    }
    bossRom = path.join(dir, 'all-vanilla.gba');
  }
  const r = await renderSelftest({
    out, bossRom: bossRom && path.resolve(bossRom), runner: path.resolve(opt('--runner', DEFAULT_RUNNER)),
    scenes: opt('--scenes', 'boot,walk,boss').split(','), record: !argv.includes('--no-record'),
  });
  if (argv.includes('--build-boss') && bossRom) for (const f of [bossRom, bossRom.replace(/\.gba$/, '.json')]) fs.rmSync(f, { force: true });
  console.log(JSON.stringify(r));
  return r.pass ? 0 : 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
