#!/usr/bin/env node
// tools/emu/check-matrix.mjs - `npm run check:matrix`: the emulator matrices in one command (docs/speedup/PLAN.md
// rank 8), with parallel jobs, one JSON result, one summary line, logs, and the ROMs / states deleted afterwards.
//
//   npm run check:matrix -- [--matrices all,ruleset,chaos] [--mods a,b] [--jobs N] [--tier quick|full] [--seeds a,b]
//                           [--fight-frames N] [--work <dir>] [--keep] [--known <known.json>]
//
// Matrices (default: all three; --mods picks the matrices that cover those mods):
//   all      diamond-all-roms.mjs (8 baselines, every mod at once) + diamond-all-smoke.mjs: 12 gym fights per ROM with
//            the DiamondSoul checks and probes; one job per ROM
//   ruleset  ruleset-roms.mjs + ruleset-smoke.mjs all (boot, gym, combo, julius, weapon, chaos, kaizo) per seed
//            (default 31337, 424242, 2026); one job per seed
//   chaos    chaosDvd-roms.mjs (every variant) + chaosDvd-smoke.mjs and chaosDesperation-smoke.mjs; one job per
//            ROM and script
// --jobs N (default 1): N jobs at once, each its own runner and emu slot (AOS_EMU_SLOTS caps the runners machine-wide:
//   set it to 2 on an otherwise idle machine).
// --tier (default AOS_EMU_TIER, else full; tools/emu/tier.mjs): full = today's frame budgets and seeds; quick (the inner
//   loop only, never a round's verdict) = all-mods fights of at most 600 frames that stop early once every hook was
//   called and 4 samples were clean (Balore and Headhunter keep 1800), the ruleset on its first seed only, and the fight-start state
//   cache (tools/emu/cache/fight-states.mjs). The scripts read the tier from AOS_EMU_TIER, which this sets for them.
// --known <file>: [{ matrix, rom, target? }] failures already known this round: still run and reported, but they do
//   not fail the check (the line says how many).
// The work directory (default <tmp>/aos-check-matrix/<time>) must be outside the project: ROMs are derived from the
// user's ROM. Afterwards the ROMs, savestates and single screenshots are deleted (--keep keeps them); the JSON
// reports, montages and logs stay. The result goes to <AOS_CHECK_RESULTS or <tmp>/aos-check-results>/matrix-<time>.json
// and one line is printed: `check:matrix PASS|FAIL ...`. Exit code 0 = pass, 2 = a new failure, 1 = setup error.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobsOption, runJobs } from './jobs.mjs';
import { DEFAULT_RUNNER, REPO_ROOT, RUNNER_BUILD, emuSettings, runnerSha256 } from './run.mjs';
import { EMU_TIERS } from './tier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const S = (f) => path.join(HERE, 'scripts', f);
const MATRICES = ['all', 'ruleset', 'chaos'];
const CHAOS_MODS = new Set(['chaosDvd', 'chaosDesperation']);
const MIN_FREE_BYTES = 3 * 1024 ** 3;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) out[a.slice(2)] = true;
    else {
      out[a.slice(2)] = v;
      i++;
    }
  }
  return out;
}

function step(script, args, logFile) {
  return new Promise((resolve) => {
    const fd = fs.openSync(logFile, 'a');
    const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', fd, fd], windowsHide: true });
    child.on('error', () => resolve(1));
    child.on('exit', (c) => {
      fs.closeSync(fd);
      resolve(c ?? 1);
    });
  });
}

/** SHA-256 over what decides an emulator verdict here: src, src-asm, vendor, tools/emu and the runner build. */
export function codeStateHash() {
  const h = createHash('sha256');
  const files = [];
  const walk = (d) => {
    let es;
    try {
      es = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  for (const d of ['src', 'src-asm', 'vendor', path.join('tools', 'emu')]) walk(path.join(REPO_ROOT, d));
  for (const f of files.sort()) h.update(path.relative(REPO_ROOT, f).replace(/\\/g, '/')).update('\0').update(fs.readFileSync(f));
  if (fs.existsSync(DEFAULT_RUNNER)) h.update(runnerSha256(DEFAULT_RUNNER));
  return h.digest('hex').slice(0, 16);
}

const isKnown = (known, matrix, rom, target) => known.some((k) => k.matrix === matrix && (!k.rom || k.rom === rom) && (!k.target || k.target === target));

function cleanup(dir) {
  // ROM-derived bulk: ROMs, savestates, single screenshots; reports, montages and logs stay
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(gba|state|raw|ss\d)$/i.test(e.name) || (/\.png$/i.test(e.name) && !/montage/i.test(e.name))) fs.rmSync(p, { force: true });
    }
  };
  if (fs.existsSync(dir)) walk(dir);
}

export async function checkMatrix(opts = {}) {
  const t0 = Date.now();
  const jobs = jobsOption(opts.jobs);
  let tier = String(opts.tier ?? process.env.AOS_EMU_TIER ?? 'full').toLowerCase();
  if (tier === 'exhaustive') tier = 'full';
  if (!EMU_TIERS.includes(tier)) throw new Error(`--tier ${opts.tier}: one of ${EMU_TIERS.join(', ')}`);
  // the scripts (and their children) read the tier from the environment
  process.env.AOS_EMU_TIER = tier;
  let matrices = opts.matrices ? String(opts.matrices).split(',') : null;
  const mods = opts.mods ? String(opts.mods).split(',') : [];
  if (!matrices) matrices = mods.length ? [...new Set(mods.flatMap((m) => (CHAOS_MODS.has(m) ? ['chaos', 'all'] : ['all'])))] : MATRICES;
  for (const m of matrices) if (!MATRICES.includes(m)) throw new Error(`unknown matrix ${m}; one of ${MATRICES.join(', ')}`);
  const rom = opts.rom || process.env.AOS_ROM;
  if (!rom || !fs.existsSync(rom)) throw new Error('no ROM: set AOS_ROM (the clean USA ROM) or pass --rom');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const work = path.resolve(opts.work || path.join(process.env.AOS_CHECK_WORK || os.tmpdir(), 'aos-check-matrix', stamp));
  const rel = path.relative(REPO_ROOT, work);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`--work ${work} is inside the project; ROM-derived files never go there`);
  fs.mkdirSync(work, { recursive: true });
  const free = fs.statfsSync(work);
  if (free.bavail * free.bsize < MIN_FREE_BYTES) throw new Error(`less than 3 GB free on the work drive (${Math.round((free.bavail * free.bsize) / 1e9)} GB); clean up scratch ROMs, savestates and emulator output first`);
  const known = opts.known ? JSON.parse(fs.readFileSync(path.resolve(opts.known), 'utf8')) : [];
  const logs = path.join(work, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const fightArgs = opts['fight-frames'] ? ['--fight-frames', String(opts['fight-frames'])] : [];
  const env = { ...process.env, AOS_ROM: path.resolve(rom), AOS_EMU_TIER: tier };
  process.env.AOS_ROM = env.AOS_ROM;
  const out = { kind: 'matrix', at: new Date().toISOString(), stateHash: codeStateHash(), tier, jobs, matrices: {}, failed: [], knownFailed: [] };
  const fail = (matrix, romName, target, why) => (isKnown(known, matrix, romName, target) ? out.knownFailed : out.failed).push({ matrix, rom: romName, target, why });

  if (matrices.includes('all')) {
    const dir = path.join(work, 'all');
    const t = Date.now();
    const built = await step(S('diamond-all-roms.mjs'), ['--out', dir], path.join(logs, 'all-roms.log'));
    let rep = null;
    if (built === 0) {
      await step(S('diamond-all-smoke.mjs'), ['--dir', dir, '--out', dir, '--jobs', String(jobs), ...fightArgs], path.join(logs, 'all-smoke.log'));
      try {
        rep = JSON.parse(fs.readFileSync(path.join(dir, 'all-smoke.json'), 'utf8'));
      } catch {
        rep = null;
      }
    }
    if (!rep) fail('all', null, null, built === 0 ? 'no all-smoke.json (see logs/all-smoke.log)' : 'ROM build failed (logs/all-roms.log)');
    else for (const r of rep) for (const tg of r.targets ?? [{ id: null, pass: r.pass, error: r.error }]) if (!tg.pass || tg.ds !== 'ok') fail('all', r.rom, tg.id, tg.error || (tg.ds !== 'ok' ? JSON.stringify(tg.ds).slice(0, 200) : 'fail'));
    const fights = rep ? rep.reduce((s, r) => s + (r.targets?.length ?? 0), 0) : 0;
    const passed = rep ? rep.reduce((s, r) => s + (r.targets ?? []).filter((x) => x.pass && x.ds === 'ok').length, 0) : 0;
    out.matrices.all = { pass: !!rep && rep.every((r) => r.pass), roms: rep?.length ?? 0, fights, passed, seconds: Math.round((Date.now() - t) / 1000), report: rep ? path.join(dir, 'all-smoke.json') : null };
  }

  if (matrices.includes('ruleset')) {
    const dir = path.join(work, 'ruleset');
    const t = Date.now();
    const seeds = opts.seeds ? String(opts.seeds).split(',') : null;
    const built = await step(S('ruleset-roms.mjs'), ['--out', dir, ...(seeds ? seeds.flatMap((s) => ['--seed', s]) : [])], path.join(logs, 'ruleset-roms.log'));
    let rep = null;
    if (built === 0) {
      const json = path.join(dir, 'ruleset-smoke.json');
      await step(S('ruleset-smoke.mjs'), ['all', '--dir', dir, '--out', path.join(dir, 'out'), '--json', json, '--jobs', String(jobs), ...(seeds ? ['--seeds', seeds.join(',')] : []), ...fightArgs], path.join(logs, 'ruleset-smoke.log'));
      try {
        rep = JSON.parse(fs.readFileSync(json, 'utf8'));
      } catch {
        rep = null;
      }
    }
    if (!rep) fail('ruleset', null, null, built === 0 ? 'no ruleset-smoke.json (logs/ruleset-smoke.log)' : 'ROM build failed (logs/ruleset-roms.log)');
    else for (const [part, bySeed] of Object.entries(rep.results)) for (const [seed, r] of Object.entries(bySeed)) if (!r.pass) fail('ruleset', `seed ${seed}`, part, r.error ? String(r.error).split('\n')[0] : 'fail');
    const cells = rep ? Object.values(rep.results).reduce((s, b) => s + Object.keys(b).length, 0) : 0;
    const passed = rep ? Object.values(rep.results).reduce((s, b) => s + Object.values(b).filter((x) => x.pass).length, 0) : 0;
    out.matrices.ruleset = { pass: !!rep?.pass, cells, passed, seconds: Math.round((Date.now() - t) / 1000), report: rep ? path.join(dir, 'ruleset-smoke.json') : null };
  }

  if (matrices.includes('chaos')) {
    const dir = path.join(work, 'chaos');
    const t = Date.now();
    const built = await step(S('chaosDvd-roms.mjs'), ['--out', dir], path.join(logs, 'chaos-roms.log'));
    const roms = built === 0 ? fs.readdirSync(dir).filter((f) => /^chaos-.*\.gba$/.test(f)) : [];
    const list = roms.flatMap((r) => [['dvd', 'chaosDvd-smoke.mjs'], ['snake', 'chaosDesperation-smoke.mjs']].map(([k, script]) => ({
      id: `${k}-${path.basename(r, '.gba')}`, script: S(script),
      args: ['--rom', path.join(dir, r), '--out', path.join(dir, k, path.basename(r, '.gba')), '--json', path.join(dir, `${k}-${path.basename(r, '.gba')}.json`)],
      result: path.join(dir, `${k}-${path.basename(r, '.gba')}.json`),
    })));
    const res = list.length ? await runJobs(list, { concurrency: jobs, logDir: logs }) : [];
    if (built !== 0) fail('chaos', null, null, 'ROM build failed (logs/chaos-roms.log)');
    for (const r of res) {
      const rr = Array.isArray(r.result) ? r.result[0] : null;
      if (!rr?.pass) fail('chaos', r.id, null, rr?.error ? String(rr.error).split('\n')[0] : rr ? 'checks failed' : `job exited ${r.code}`);
    }
    out.matrices.chaos = { pass: built === 0 && res.every((r) => Array.isArray(r.result) && r.result[0]?.pass), runs: res.length, passed: res.filter((r) => Array.isArray(r.result) && r.result[0]?.pass).length, seconds: Math.round((Date.now() - t) / 1000) };
  }

  if (!opts.keep) cleanup(work);
  out.seconds = Math.round((Date.now() - t0) / 1000);
  out.pass = out.failed.length === 0;
  out.work = work;
  out.runner = { build: RUNNER_BUILD || '1.0.0', sha256: fs.existsSync(DEFAULT_RUNNER) ? runnerSha256(DEFAULT_RUNNER) : null };
  out.settings = emuSettings();
  out.env = { AOS_EMU_SLOTS: process.env.AOS_EMU_SLOTS || '1', AOS_REFERENCE: process.env.AOS_REFERENCE || null, AOS_EMU_TIER: tier };
  const resultsDir = process.env.AOS_CHECK_RESULTS || path.join(os.tmpdir(), 'aos-check-results');
  fs.mkdirSync(resultsDir, { recursive: true });
  out.resultFile = path.join(resultsDir, `matrix-${stamp}.json`);
  fs.writeFileSync(out.resultFile, JSON.stringify(out, null, 1));
  const parts = Object.entries(out.matrices).map(([k, m]) => `${k} ${m.passed}/${m.fights ?? m.cells ?? m.runs}`);
  out.line = `check:matrix ${out.pass ? 'PASS' : 'FAIL'} tier=${tier} ${parts.join(', ')}; ${out.failed.length} failed${out.knownFailed.length ? ` (+${out.knownFailed.length} known)` : ''}; ${(out.seconds / 60).toFixed(1)} min, jobs ${jobs}, render ${out.settings.render}, sampling ${out.settings.sampling}; state ${out.stateHash}; ${out.resultFile}`;
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  checkMatrix(opts).then((r) => {
    console.log(r.line);
    process.exitCode = r.pass ? 0 : 2;
  }, (e) => {
    console.error(`check:matrix setup error: ${e.message}`);
    process.exitCode = 1;
  });
}
