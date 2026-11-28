#!/usr/bin/env node
// tools/emu/smoke.mjs - window-free emulator smoke matrix: every ROM x every scenario, one fresh runner per cell.
//
//   node tools/emu/smoke.mjs --rom <a.gba> [--rom <b.gba> ...] [--scenario control-check ...] [--out <dir>]
//                            [--json <summary.json>] [--ds-canary] [--jobs N]
//   default scenarios: boot-to-title, control-check
//   --jobs N: one process per cell, N at once (each its own runner and emu slot; logs in <out>/logs)
//
// Library: import { smoke } from './tools/emu/smoke.mjs';
//          const s = await smoke({ roms: [...], scenarios: ['control-check'], outDir });   // s.pass, s.cells[]
// Exit code 0 when every cell passes, 2 otherwise, 1 on setup errors. Documentation: docs/EMULATOR-TESTS.md.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { jobsOption, runJobs } from './jobs.mjs';
import { AosEmu } from './run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCENARIO_FILES = {
  'boot-to-title': 'boot-to-title.mjs',
  'new-game': 'new-game.mjs',
  'control-check': 'control-check.mjs',
  'hello-hook': 'hello-hook.mjs',
  'watchdog-selftest': 'watchdog-selftest.mjs',
};

const romTagOf = (rom) => path.basename(rom).replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 40);

async function runCell(rom, scenario, base, options, hangFrames) {
  const file = SCENARIO_FILES[scenario];
  if (!file) throw new Error(`unknown scenario ${scenario}`);
  const mod = await import(pathToFileURL(path.join(HERE, 'scripts', file)).href);
  const cellOut = path.join(base, romTagOf(rom), scenario);
  mkdirSync(cellOut, { recursive: true });
  const started = Date.now();
  const emu = await AosEmu.start({ rom, outDir: cellOut, hangFrames });
  let result;
  try {
    result = await mod.run(emu, { ...options, positional: [] });
  } catch (e) {
    result = { pass: false, error: e.message };
  }
  const report = await emu.close();
  return {
    rom, crc32: report?.rom.crc32, scenario, pass: !!result.pass && report?.result === 'ok',
    emulator: report && { result: report.result, fail: report.fail, frames: report.frames, fps: report.fps,
      slots: report.slots, events: report.events.length },
    ms: Date.now() - started, outDir: cellOut, result,
  };
}

export async function smoke({ roms, scenarios = ['boot-to-title', 'control-check'], outDir, options = {}, hangFrames, jobs = 1 } = {}) {
  const base = path.resolve(outDir || process.env.AOS_EMU_OUT || path.join(os.tmpdir(), 'aos-emu'));
  const grid = roms.flatMap((rom) => scenarios.map((scenario) => ({ rom, scenario })));
  for (const { scenario } of grid) if (!SCENARIO_FILES[scenario]) throw new Error(`unknown scenario ${scenario}`);
  if (jobs > 1 && grid.length > 1) {
    mkdirSync(base, { recursive: true });
    const tmp = mkdtempSync(path.join(base, '.jobs-'));
    const res = await runJobs(grid.map(({ rom, scenario }, i) => ({
      id: `${romTagOf(rom)}-${scenario}`, script: fileURLToPath(import.meta.url),
      args: ['--cell', '--rom', rom, '--scenario', scenario, '--out', base, '--json', path.join(tmp, `${i}.json`),
        ...(options['ds-canary'] ? ['--ds-canary'] : []), ...(hangFrames ? ['--hang-frames', String(hangFrames)] : [])],
      result: path.join(tmp, `${i}.json`),
    })), { concurrency: jobs, logDir: path.join(base, 'logs') });
    rmSync(tmp, { recursive: true, force: true });
    const cells = res.map((r, i) => r.result ?? { rom: grid[i].rom, scenario: grid[i].scenario, pass: false, result: { error: `job exited ${r.code}; log ${r.log}` } });
    return { pass: cells.every((c) => c.pass), cells };
  }
  const cells = [];
  for (const { rom, scenario } of grid) cells.push(await runCell(rom, scenario, base, options, hangFrames));
  return { pass: cells.every((c) => c.pass), cells };
}

function parseArgs(argv) {
  const out = { rom: [], scenario: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    const next = argv[i + 1];
    const value = next !== undefined && !next.startsWith('--') ? (i++, next) : true;
    if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = value;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.rom.length ? args.rom : process.env.AOS_ROM ? [process.env.AOS_ROM] : [];
  if (!roms.length) {
    console.error('usage: node tools/emu/smoke.mjs --rom <file.gba> [--rom ...] [--scenario name ...] [--out dir] [--json file] [--jobs N]');
    return 1;
  }
  const hangFrames = args['hang-frames'] ? Number(args['hang-frames']) : undefined;
  if (args.cell) {
    // one cell of a --jobs run (internal)
    const c = await runCell(path.resolve(roms[0]), args.scenario[0], path.resolve(args.out), { 'ds-canary': !!args['ds-canary'] }, hangFrames);
    writeFileSync(path.resolve(args.json), JSON.stringify(c, null, 2));
    return c.pass ? 0 : 2;
  }
  const summary = await smoke({
    roms: roms.map((r) => path.resolve(r)),
    scenarios: args.scenario.length ? args.scenario : undefined,
    outDir: args.out === true ? undefined : args.out,
    options: { 'ds-canary': !!args['ds-canary'] },
    hangFrames,
    jobs: jobsOption(args.jobs),
  });
  if (args.json) writeFileSync(path.resolve(args.json), JSON.stringify(summary, null, 2));
  const table = summary.cells.map((c) => ({ rom: path.basename(c.rom), crc32: c.crc32, scenario: c.scenario, pass: c.pass,
    frames: c.emulator?.frames, fps: c.emulator?.fps, ms: c.ms, error: c.result?.error || c.emulator?.fail?.detail || undefined }));
  console.log(JSON.stringify({ pass: summary.pass, cells: table }, null, 2));
  return summary.pass ? 0 : 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
