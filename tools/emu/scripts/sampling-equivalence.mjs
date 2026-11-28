#!/usr/bin/env node
// tools/emu/scripts/sampling-equivalence.mjs - one-time equivalence proof of the batched per-frame sampling
// (docs/speedup/PLAN.md rank 10, guardrail G7). Each hot loop runs twice in this process:
//   legacy   runner 1.0.0 (.tools/mgba/0.10.5/bin/aos-runner.exe), AOS_EMU_SAMPLING=legacy, render always: one round
//            trip per read, exactly today's work;
//   batched  the current runner (run.mjs RUNNER_BUILD), AOS_EMU_SAMPLING=batched (prefetch after every frame command,
//            reads answered from it; comboStep through `step`), lazy rendering (render off in the screenshot-free
//            measure loops).
// The per-frame sample series - every value a read returned, in order (run.mjs read log, AOS_EMU_READLOG) - must be
// identical, and so must the scenario's report (timings, versions and render statistics removed) and every PNG it
// wrote. Boot reuse is off in both runs (boot-reuse-check.mjs proves that separately).
//
// Loops: deathPhase2-gfx measure() + juliusTwin-lib chaseAndHit, juliusTwin-gfx measure(), ruleset-smoke comboStep,
// chaosDvd-lib chaseAndHit, the Graham / Death / Balore probes and samples of diamond-all-smoke, the
// doubleBaloreTogether-smoke p1 sampling.
//
//   node tools/emu/scripts/sampling-equivalence.mjs --dir <scratch dir> [--build-roms] [--cases a,b] [--legacy-runner <exe>]
//   --build-roms builds the ROMs into <dir> first (about 1 minute); <dir> must be outside the project.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu, DEFAULT_RUNNER, LEGACY_RUNNER } from '../run.mjs';
import { safeOutDir } from './juliusTwin-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha1 = (b) => createHash('sha1').update(b).digest('hex');

const BUILDS = [
  ['deathPhase2-roms.mjs', ['--build', 'vanilla:double']],
  ['juliusTwin-roms.mjs', ['--build', 'vanilla:twin']],
  ['ruleset-roms.mjs', ['--seed', '424242', '--no-kaizo']],
  ['chaosDvd-roms.mjs', ['--variant', 'vanilla']],
  ['diamond-all-roms.mjs', ['--build', 'vanilla']],
  ['doubleBaloreTogether-roms.mjs', ['--build', 'vanilla']],
];

export const CASES = {
  deathGfx: { rom: 'dp-vanilla-double.gba', run: async (rom, out) => (await import('./deathPhase2-gfx.mjs')).runDeathGfx({ rom, out, frames: 600, noShots: true }) },
  juliusGfx: { rom: 'jt-vanilla-twin.gba', run: async (rom, out) => (await import('./juliusTwin-gfx.mjs')).runJuliusGfx({ rom, out, frames: 300, noShots: true }) },
  combo: { rom: 'rs-424242-gym.gba', run: async (rom, out) => (await import('./ruleset-smoke.mjs')).runRulesetSmoke({ parts: ['combo'], dir: path.dirname(rom), out, seeds: [424242], comboFrames: 600, targets: ['creakingSkull'] }) },
  chaosDvd: { rom: 'chaos-vanilla.gba', run: async (rom, out) => (await import('./chaosDvd-smoke.mjs')).runDvdSmoke({ rom, out }) },
  allProbes: { rom: 'all-vanilla.gba', run: async (rom, out) => (await import('./diamond-all-smoke.mjs')).runAllSmoke({ rom, out, targets: 'balore,death,graham', 'fight-frames': 300 }) },
  dbtP1: { rom: 'dbt-vanilla-std.gba', run: async (rom, out) => (await import('./doubleBaloreTogether-smoke.mjs')).runTogetherSmoke({ rom, out, plans: 'p1', long: 600 }) },
};

const VOLATILE = new Set(['seconds', 'ms', 'fps', 'runnerVersion', 'render', 'secondsTotal', 'elapsed', 'startedAt']);
function normalize(v) {
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.has(k)).map(([k, x]) => [k, normalize(x)]));
  return v;
}

function pngHashes(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.png$/i.test(e.name)) out[path.relative(dir, p)] = sha1(fs.readFileSync(p));
    }
  };
  walk(dir);
  return out;
}

async function runOnce(c, rom, out, mode, runner) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  // (both legs run live: no reused verdict, no stored boot - tools/emu/cache)
  const env = { AOS_EMU_SAMPLING: mode === 'legacy' ? 'legacy' : 'batched', AOS_EMU_RENDER: mode === 'legacy' ? 'always' : 'lazy', AOS_EMU_READLOG: '1', AOS_EMU_BOOT_REUSE: '0', AOS_RUNNER: runner, AOS_EMU_VERDICT_CACHE: 'off', AOS_EMU_STATE_CACHE: 'off' };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  AosEmu.logged.length = 0;
  const t0 = Date.now();
  let report;
  try {
    report = await c.run(rom, out);
  } catch (e) {
    report = { error: e.stack || e.message };
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const ms = Date.now() - t0;
  const emus = AosEmu.logged.splice(0);
  const log = emus.flatMap((e, i) => e.readLog.map((l) => `${i} ${l}`));
  const stats = emus.reduce((s, e) => ({ commands: s.commands + e.stats.commands, served: s.served + e.stats.served, prefetchBytes: s.prefetchBytes + e.stats.prefetchBytes }), { commands: 0, served: 0, prefetchBytes: 0 });
  return { ms, log, report: JSON.stringify(normalize(report)), pngs: pngHashes(out), stats, pass: !!report?.pass, error: report?.error };
}

export async function samplingEquivalence({ dir, cases = Object.keys(CASES), legacyRunner = LEGACY_RUNNER, runner = DEFAULT_RUNNER }) {
  const results = [];
  for (const name of cases) {
    const c = CASES[name];
    const rom = path.join(dir, c.rom);
    if (!fs.existsSync(rom)) {
      results.push({ case: name, pass: false, error: `no ROM ${rom} (--build-roms)` });
      continue;
    }
    const out = path.join(dir, `se-${name}`);
    const a = await runOnce(c, rom, out, 'legacy', legacyRunner);
    const b = await runOnce(c, rom, out, 'batched', runner);
    fs.rmSync(out, { recursive: true, force: true });
    let firstLogDiff = -1;
    for (let i = 0; i < Math.max(a.log.length, b.log.length); i++) if (a.log[i] !== b.log[i]) {
      firstLogDiff = i;
      break;
    }
    const pngDiff = [...new Set([...Object.keys(a.pngs), ...Object.keys(b.pngs)])].filter((k) => a.pngs[k] !== b.pngs[k]);
    const same = firstLogDiff < 0 && a.report === b.report && pngDiff.length === 0;
    results.push({
      case: name,
      pass: same, // equivalence; scenarioPassed tells whether the (shortened) scenario itself passed
      sameSamples: firstLogDiff < 0,
      sameReport: a.report === b.report,
      samePngs: pngDiff.length === 0,
      scenarioPassed: [a.pass, b.pass],
      reads: [a.log.length, b.log.length],
      pngs: Object.keys(a.pngs).length,
      seconds: [Math.round(a.ms / 100) / 10, Math.round(b.ms / 100) / 10],
      commands: [a.stats.commands, b.stats.commands],
      served: b.stats.served,
      prefetchMiB: Math.round(b.stats.prefetchBytes / 1048576),
      firstLogDiff: firstLogDiff < 0 ? null : { at: firstLogDiff, legacy: a.log[firstLogDiff], batched: b.log[firstLogDiff] },
      pngDiff: pngDiff.slice(0, 5),
      errors: [a.error, b.error].filter(Boolean).map((e) => e.split('\n')[0]),
    });
    console.log(JSON.stringify(results.at(-1)));
  }
  return { pass: results.every((r) => r.pass), results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const dir = opt('--dir');
  if (!dir) {
    console.error('usage: sampling-equivalence.mjs --dir <scratch dir> [--build-roms] [--cases a,b] [--legacy-runner <exe>] [--runner <exe>]');
    process.exit(1);
  }
  const d = safeOutDir(dir);
  if (argv.includes('--build-roms')) {
    for (const [script, args] of BUILDS) {
      const r = spawnSync(process.execPath, [path.join(HERE, script), '--out', d, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
      if (r.status !== 0) {
        console.error(`${script} failed`);
        process.exit(1);
      }
    }
  }
  samplingEquivalence({ dir: d, cases: opt('--cases', Object.keys(CASES).join(',')).split(','), legacyRunner: path.resolve(opt('--legacy-runner', LEGACY_RUNNER)), runner: path.resolve(opt('--runner', process.env.AOS_RUNNER || DEFAULT_RUNNER)) }).then((r) => {
    console.log(JSON.stringify({ pass: r.pass, cases: r.results.map((x) => `${x.case}: ${x.pass ? 'PASS' : 'FAIL'}`) }));
    process.exitCode = r.pass ? 0 : 2;
  }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
