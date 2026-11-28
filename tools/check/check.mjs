#!/usr/bin/env node
// tools/check/check.mjs - the check commands every agent runs tests through (docs/TESTING.md; docs/speedup/PLAN.md
// ranks 2, 4, 8, 12, 16, 17; guardrail G6).
//
//   npm run check:quick                       after each change: what the change can affect (impact.mjs), quick tier,
//                                             no emulator, plus tsc and the template / allocation checks; it also
//                                             names the emulator matrices the change can affect (matricesDue);
//                                             --emu also runs the selected emulator tests (quick emulator tier)
//   npm run check:mod -- <mod>[,<mod>]        before hand-off: those mods' files, the DiamondSoul shared files and
//                                             diamond-pipeline, with the emulator (quick tier; --full-tier for full)
//   npm run check:full [-- --idle]            the whole suite, full tier = exactly today's tests, one pass; then G1: its
//                                             report must hold every frozen test of tests/inventory/full-tier.json
//                                             (tools/check/inventory.mjs), else the check fails ("G1 SHRANK")
//   npm run check:reference [-- --idle]       check:full with AOS_REFERENCE=1: every cache and speed-up off (G6)
//   npm run check:matrix -- [args]            the emulator matrices (tools/emu/check-matrix.mjs) in a snapshot; --tier
//                                             quick|full (default full, never the shell's AOS_EMU_TIER)
//   npm run check:status                      slots, snapshots, green stamps, last results, disk, cache
//   npm run check:cache -- [--clear [dir]] [--enforce]   the speed-up cache: size per folder, clear, apply the cap
//   node tools/check/check.mjs select         what check:quick would run now (nothing is run)
//
// Common options: --in-tree (run in the project instead of a snapshot), --workers N, --known <known.json> (failures
// already known this round: still run and listed, but they do not fail the check), --quiet (vitest output to the log
// only), --label <text> (shown to other agents waiting for a slot; or AOS_AGENT_LABEL), --list (print what would run
// and stop: no slot, no snapshot, no test). Arguments after `--` go to vitest unchanged (such a run is "partial":
// it writes no green stamp).
//
// Every command: refuses to start below the disk floor (tools/lib/slots.mjs; AOS_DISK_FLOOR_GB, default 3) and warns
// below 10 GB; takes its weight of the machine-wide cpu pool (WEIGHTS; it waits, it never runs beside too much);
// runs in a snapshot of the tree (tools/check/snapshot.mjs) unless --in-tree; writes the vitest JSON report, a log and
// a result JSON to AOS_CHECK_RESULTS (default %TEMP%\aos-check-results) and prints one line to quote:
//   check:full PASS state=<16 hex> tier=full files 52/52 tests 1076 passed 0 failed 14 skipped wall 21.3 min ...
// A green check:full or check:reference writes the stamp green-full.json, a green check:quick green-quick.json
// (<results>\stamps); check:quick selects by the files changed since the newer of the two (--since full: since the
// last green full run). Afterwards the speed-up cache is trimmed to its cap (tools/lib/cache-root.mjs).
// Exit code: 0 pass, 1 fail, 2 usage or setup error.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEIGHTS, acquire, checkDiskFloor, holders, requireDiskFloor, status as slotStatus } from '../lib/slots.mjs';
import { cacheCapBytes, cacheRoot, cacheStats, clearCache, enforceCacheCap } from '../lib/cache-root.mjs';
import { createSnapshot, listSnapshots, snapshotBase, useSnapshot } from './snapshot.mjs';
import { diffStamps, matrixCommand, selectMatrices, selectTests, stamp as stampTree } from './impact.mjs';
import { INVENTORY_REL, compareInventory, describeComparison, idsFromReport } from './inventory.mjs';
import { REPO, linkedSignature, walkProject } from './tree.mjs';

// Checks run at low CPU priority so the PC stays usable while they run; Windows hands the priority class on to every
// process a check starts (vitest workers, emulator runners). AOS_PRIORITY=normal opts out.
if (process.env.AOS_PRIORITY !== 'normal') {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Not permitted on this system: run at the inherited priority.
  }
}

export const resultsDir = (env = process.env) => (env.AOS_CHECK_RESULTS ? path.resolve(env.AOS_CHECK_RESULTS) : path.join(os.tmpdir(), 'aos-check-results'));
const stampsDir = () => path.join(resultsDir(), 'stamps');

/** Sample-size knobs that may lower coverage; the full tier runs today's defaults, so they are removed there. */
const SAMPLE_KNOBS = ['E2E_RANDOM', 'RELINK_FUZZ', 'QOL_FUZZ', 'FUSE_FULL'];
/** Speed-up switches: removed for the reference run, where AOS_REFERENCE=1 turns every one of them off. */
const SPEEDUP_SWITCH = /^AOS_(CACHE(_[A-Z0-9_]+)?|[A-Z0-9_]+_CACHE|[A-Z0-9_]+_MEMO(_[A-Z]+)?|EMU_RENDER|EMU_SAMPLING|EMU_BOOT_REUSE|[A-Z0-9_]+_REUSE|EMU_FIGHT_STATES?)$/;

// ------------------------------------------------------------------------------------------------ arguments
export function parseArgs(argv) {
  const dd = argv.indexOf('--');
  const own = dd >= 0 ? argv.slice(0, dd) : argv;
  const passthrough = dd >= 0 ? argv.slice(dd + 1) : [];
  const flags = {};
  const positional = [];
  const VALUE = new Set(['--workers', '--known', '--label', '--since', '--files', '--clear', '--jobs', '--tier', '--mods']);
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a.startsWith('--')) {
      if (VALUE.has(a) && own[i + 1] !== undefined && !own[i + 1].startsWith('--')) flags[a.slice(2)] = own[++i];
      else flags[a.slice(2)] = true;
    } else positional.push(a);
  }
  return { cmd: positional[0], args: positional.slice(1), flags, passthrough, raw: own.slice(1) };
}

// ------------------------------------------------------------------------------------------------ helpers
const stampOf = (when) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(stampsDir(), `green-${when}.json`), 'utf8'));
  } catch {
    return null;
  }
};

function writeStamp(when, s, meta) {
  fs.mkdirSync(stampsDir(), { recursive: true });
  const f = path.join(stampsDir(), `green-${when}.json`);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...meta, state: s.state, linkedSignature: s.linkedSignature, linkedAll: s.linkedAll ?? null, files: s.files }));
  fs.renameSync(tmp, f);
}

const stampTime = (s) => (s?.time ? Date.parse(s.time) : 0);

/**
 * The signature of the attached directories (node_modules, .tools, research) of the whole tree, whatever the snapshot
 * variant: a check:quick snapshot leaves .tools/mgba out, so its own signature never equals a check:full stamp's, and
 * every check:quick after a green check:full would select every file.
 */
const linkedAllOf = () => linkedSignature(walkProject(REPO));
/**
 * Did node_modules / .tools / research change since the stamps? Compared with the newest stamp that knows the whole
 * tree's signature (linkedAll; a check:full / check:reference stamp's own signature is that, its snapshot attaches
 * everything); with none, the stamps' own signatures as before.
 */
export function linkedDiffers(stamps, cur) {
  const known = stamps
    .filter(Boolean)
    .map((st) => ({ st, all: st.linkedAll ?? (/^check:(full|reference)$/.test(st.cmd ?? '') ? st.linkedSignature : null) }))
    .filter((x) => x.all)
    .sort((a, b) => stampTime(b.st) - stampTime(a.st));
  if (known.length && cur.linkedAll) return known[0].all !== cur.linkedAll;
  const base = stamps.filter(Boolean).sort((a, b) => stampTime(b) - stampTime(a))[0];
  return !!base && base.linkedSignature !== cur.linkedSignature;
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Runs a process; output to the log (and the console unless quiet). Resolves with the exit code. */
function run(cmdLine, { cwd, env, log, quiet, prefix = '' }) {
  return new Promise((resolve) => {
    const child = spawn(cmdLine[0], cmdLine.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out = (chunk) => {
      fs.appendFileSync(log, chunk);
      if (!quiet) process.stdout.write(prefix ? String(chunk).replace(/^(?=.)/gm, prefix) : chunk);
    };
    child.stdout.on('data', out);
    child.stderr.on('data', out);
    child.on('error', (e) => {
      out(`\n[check] could not start ${cmdLine.join(' ')}: ${e.message}\n`);
      resolve(1);
    });
    child.on('exit', (code, sig) => resolve(code ?? (sig ? 1 : 0)));
  });
}

function readKnown(file) {
  if (!file) return [];
  const j = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  const list = Array.isArray(j) ? j : j.known ?? [];
  return list.map((k) => ({ file: String(k.file ?? '').replace(/^.*?tests[\\/]/, ''), test: k.test ?? null, owner: k.owner ?? null, cause: k.cause ?? null }));
}

/** Pass / fail counts from a vitest JSON report, with the known failures set apart. */
export function summarize(report, known = []) {
  const files = { passed: 0, failed: 0, skipped: 0, total: 0 };
  const tests = { passed: 0, failed: 0, skipped: 0, total: 0 };
  const failures = [];
  const knownHits = [];
  for (const tr of report.testResults ?? []) {
    const file = String(tr.name).replace(/\\/g, '/').replace(/^.*\/tests\//, '');
    files.total++;
    const results = tr.assertionResults ?? [];
    const failedHere = results.filter((a) => a.status === 'failed');
    if (tr.status === 'failed' && !failedHere.length) failedHere.push({ fullName: `(file failed: ${String(tr.message ?? '').split('\n')[0].slice(0, 200)})`, status: 'failed' });
    const allSkipped = results.length > 0 && results.every((a) => a.status === 'pending' || a.status === 'skipped' || a.status === 'todo');
    if (failedHere.length) files.failed++;
    else if (allSkipped) files.skipped++;
    else files.passed++;
    for (const a of results) {
      tests.total++;
      if (a.status === 'passed') tests.passed++;
      else if (a.status === 'failed') tests.failed++;
      else tests.skipped++;
    }
    for (const a of failedHere) {
      const name = a.fullName ?? [...(a.ancestorTitles ?? []), a.title].join(' > ');
      const k = known.find((x) => (x.file === file || x.file === `tests/${file}`) && (!x.test || name.includes(x.test)));
      (k ? knownHits : failures).push({ file: `tests/${file}`, test: name, ...(k ? { owner: k.owner, cause: k.cause } : {}) });
    }
  }
  return { files, tests, failures, knownHits };
}

function agentLabel(flags) {
  return String(flags.label ?? process.env.AOS_AGENT_LABEL ?? '').slice(0, 60);
}

async function takeSlots(cmd, weight, flags) {
  const label = `check:${cmd}${agentLabel(flags) ? ` (${agentLabel(flags)})` : ''}`;
  const t0 = Date.now();
  const h = await acquire('cpu', {
    weight,
    label,
    onWait: (i) =>
      console.error(`[check] waiting ${Math.round(i.waitedMs / 1000)} s for ${i.weight} of ${i.capacity} cpu slots; held by ${i.holders.map((x) => `${x.label} (pid ${x.pid})`).join('; ') || '?'}${i.ahead ? `; ${i.ahead} ahead` : ''}`),
  });
  return { handle: h, waitedMs: Date.now() - t0 };
}

function diskOrExit() {
  try {
    return requireDiskFloor();
  } catch (e) {
    console.error(`[check] ${e.message}`);
    process.exit(2);
  }
}

// ------------------------------------------------------------------------------------------------ the suite runs
/**
 * One check run: slots, snapshot, optional selection and side steps, vitest, result. `plan(ctx)` returns
 * { files: [..] | null (all), steps: [{ name, cmd }], parallel: [{ name, cmd }], reasons: [..] } in the run's cwd.
 */
async function runCheck({ cmd, tier, weight, workers, env, variant, flags, passthrough, plan, stampAs }) {
  const t0 = Date.now();
  if (flags.list) {
    // what the command would run, from the current tree; nothing is run and no slot is taken
    fs.mkdirSync(snapshotBase(), { recursive: true });
    const codeState = stampTree(REPO, { cacheFile: path.join(snapshotBase(), 'hash-cache.json') });
    const p = await plan({ cwd: REPO, codeState });
    console.log(`check:${cmd} tier=${tier} state=${codeState.state.slice(0, 16)} cpu weight ${weight}, workers ${workers}`);
    for (const r of p.reasons ?? []) console.log(`  ${r}`);
    console.log(p.files === null ? '  vitest: every test file' : `  vitest (${p.files.length}): ${p.files.join(' ') || '(none)'}`);
    for (const s of [...(p.steps ?? []), ...(p.parallel ?? [])]) console.log(`  step ${s.name}: ${s.cmd.slice(1).map((a) => path.basename(a) === a ? a : path.relative(REPO, a) || a).join(' ')}`);
    return 0;
  }
  const disk = diskOrExit();
  const { handle, waitedMs } = await takeSlots(cmd, weight, flags);
  const results = resultsDir();
  fs.mkdirSync(results, { recursive: true });
  const id = `${cmd}-${timestamp()}-${process.pid}`;
  const log = path.join(results, `${id}.log`);
  const reportFile = path.join(results, `${id}.vitest.json`);
  const resultFile = path.join(results, `${id}.json`);
  fs.writeFileSync(log, '');
  let releaseSnap = () => {};
  let cwd = REPO;
  let snapInfo = null;
  let codeState;
  try {
    if (!flags['in-tree']) {
      const s = await createSnapshot({ variant, log: (l) => console.error(`[snapshot] ${l}`) });
      releaseSnap = useSnapshot(s.dir);
      cwd = s.dir;
      snapInfo = { dir: s.dir, reused: s.reused, ms: s.ms };
      codeState = { state: s.state, files: s.hashes, linkedSignature: s.linkedSignature, linkedAll: linkedAllOf() };
      console.error(`[check] snapshot ${s.dir} (${s.reused ? 'reused' : `${s.copied} files copied`}, ${(s.ms / 1000).toFixed(1)} s)`);
    } else {
      fs.mkdirSync(snapshotBase(), { recursive: true });
      codeState = stampTree(REPO, { cacheFile: path.join(snapshotBase(), 'hash-cache.json') });
      codeState.linkedAll = codeState.linkedSignature;
      console.error('[check] --in-tree: running in the shared project tree; other agents\' edits can change the result');
    }
    const p = await plan({ cwd, codeState });
    for (const r of p.reasons ?? []) console.error(`[check] ${r}`);
    const header = [
      `check:${cmd} tier=${tier} state=${codeState.state.slice(0, 16)} cwd=${cwd}`,
      `started ${new Date().toISOString()}, cpu weight ${weight}, workers ${workers}, slot wait ${Math.round(waitedMs / 1000)} s, ${disk.message.split('\n')[0]}`,
      `env: ${Object.keys(env).filter((k) => /^AOS_|^(E2E_RANDOM|RELINK_FUZZ|QOL_FUZZ|FUSE_FULL)$/.test(k) && k !== 'AOS_ROM' && k !== 'AOS_SLOTS_HELD').sort().map((k) => `${k}=${env[k]}`).join(' ') || '(no overrides)'}`,
      ...(p.reasons ?? []).map((r) => `selection: ${r}`),
      '',
    ].join('\n');
    fs.appendFileSync(log, header + '\n');

    const stepResults = [];
    const parallel = (p.parallel ?? []).map((s) => {
      const slog = path.join(results, `${id}.${s.name}.log`);
      fs.writeFileSync(slog, '');
      return run(s.cmd, { cwd, env, log: slog, quiet: true }).then((code) => {
        const tail = fs.readFileSync(slog, 'utf8').trim().split('\n').slice(-15).join('\n');
        fs.appendFileSync(log, `\n--- ${s.name}: exit ${code} (log ${slog})\n${tail}\n`);
        if (code !== 0 && !flags.quiet) console.log(`\n[check] ${s.name} failed:\n${tail}`);
        stepResults.push({ name: s.name, code, log: slog });
      });
    });
    for (const s of p.steps ?? []) {
      const slog = path.join(results, `${id}.${s.name}.log`);
      fs.writeFileSync(slog, '');
      const code = await run(s.cmd, { cwd, env, log: slog, quiet: true });
      const tail = fs.readFileSync(slog, 'utf8').trim().split('\n').slice(-15).join('\n');
      fs.appendFileSync(log, `\n--- ${s.name}: ${s.cmd.slice(1).join(' ')}: exit ${code} (log ${slog})\n${tail}\n`);
      if (!flags.quiet) console.log(code === 0 ? `[check] ${s.name}: ok` : `\n[check] ${s.name} failed (exit ${code}):\n${tail}`);
      stepResults.push({ name: s.name, code, log: slog });
    }
    let vitestCode = 0;
    let summary = { files: { passed: 0, failed: 0, skipped: 0, total: 0 }, tests: { passed: 0, failed: 0, skipped: 0, total: 0 }, failures: [], knownHits: [] };
    let reportOk = true;
    if (p.files === null || p.files.length) {
      const args = [
        process.execPath,
        path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs'),
        'run',
        ...(p.files ?? []),
        `--maxWorkers=${workers}`,
        '--minWorkers=1',
        '--reporter=default',
        '--reporter=json',
        `--outputFile.json=${reportFile.replace(/\\/g, '/')}`,
        ...passthrough,
      ];
      fs.appendFileSync(log, `\n--- vitest: ${args.slice(2).join(' ')}\n`);
      vitestCode = await run(args, { cwd, env, log, quiet: flags.quiet });
      try {
        summary = summarize(JSON.parse(fs.readFileSync(reportFile, 'utf8')), readKnown(flags.known));
      } catch (e) {
        reportOk = false;
        summary.failures.push({ file: '(vitest)', test: `no JSON report (${e.code ?? e.message}); vitest exit ${vitestCode}: crashed or out of memory? see ${log}` });
      }
    }
    await Promise.all(parallel);
    // G1 (docs/TESTING.md section 3): a whole full-tier run must have run every frozen test of the full tier
    let inventory = null;
    if (p.inventory && !passthrough.length && reportOk && fs.existsSync(reportFile)) {
      try {
        const frozen = JSON.parse(fs.readFileSync(path.join(cwd, INVENTORY_REL), 'utf8'));
        const r = compareInventory(frozen.files, idsFromReport(JSON.parse(fs.readFileSync(reportFile, 'utf8'))));
        inventory = { ok: r.ok, frozen: r.counts.frozen, ran: r.counts.current, missing: r.missing, added: r.added.length };
        const lines = describeComparison(r);
        fs.appendFileSync(log, `\n${lines.join('\n')}\n`);
        if (!flags.quiet || !r.ok) console.log(lines.slice(0, r.ok ? 1 : 45).join('\n'));
        if (!r.ok) summary.failures.push({ file: '(G1 inventory)', test: `the full tier shrank: ${r.missing.length} frozen test(s) of ${INVENTORY_REL} did not run (first: ${r.missing[0]})` });
      } catch (e) {
        inventory = { ok: false, error: e.message };
        summary.failures.push({ file: '(G1 inventory)', test: `the frozen inventory could not be compared: ${e.message}` });
      }
    }
    const stepFailures = stepResults.filter((s) => s.code !== 0);
    // a non-zero vitest exit is explained only by known failures; unhandled errors (vitest prints a section for them)
    // or a crashed worker always fail the check
    const unhandled = vitestCode !== 0 && /Unhandled (Errors?|Rejection)|Worker exited unexpectedly|heap out of memory/i.test(fs.readFileSync(log, 'utf8'));
    if (unhandled) summary.failures.push({ file: '(vitest)', test: `unhandled error or crashed worker (vitest exit ${vitestCode}); see ${log}` });
    const pass = reportOk && summary.failures.length === 0 && stepFailures.length === 0 && (vitestCode === 0 || summary.knownHits.length > 0);
    const partial = passthrough.length > 0;
    const wallS = (Date.now() - t0) / 1000;
    const result = {
      tool: 'tools/check/check.mjs',
      cmd: `check:${cmd}`,
      pass,
      tier,
      state: codeState.state,
      cwd,
      snapshot: snapInfo,
      started: new Date(t0).toISOString(),
      wallSeconds: Math.round(wallS),
      slotWaitSeconds: Math.round(waitedMs / 1000),
      weight,
      workers,
      selection: p.files === null ? 'all' : p.files,
      partial,
      vitestArgs: passthrough,
      reasons: p.reasons ?? [],
      steps: stepResults,
      vitestExit: vitestCode,
      files: summary.files,
      tests: summary.tests,
      failures: summary.failures,
      known: summary.knownHits,
      log,
      report: fs.existsSync(reportFile) ? reportFile : null,
      env: Object.fromEntries(Object.entries(env).filter(([k]) => /^AOS_(?!ROM$|SLOTS_HELD$)|^(E2E_RANDOM|RELINK_FUZZ|QOL_FUZZ|FUSE_FULL)$/.test(k))),
      inventory,
      ...(p.extra ?? {}),
    };
    fs.writeFileSync(resultFile, JSON.stringify(result, null, 1));
    // a run narrowed by vitest arguments after `--` is not a green stamp of the whole selection
    if (pass && stampAs && !partial) writeStamp(stampAs, codeState, { cmd: `check:${cmd}`, time: new Date().toISOString(), result: resultFile });
    try {
      enforceCacheCap();
    } catch {
      /* best effort */
    }
    const vt = p.files === null || p.files.length ? ` files ${summary.files.passed + summary.files.skipped}/${summary.files.total} tests ${summary.tests.passed} passed ${summary.tests.failed} failed ${summary.tests.skipped} skipped` : ' (no test file selected)';
    const line =
      `check:${cmd} ${pass ? 'PASS' : 'FAIL'} state=${codeState.state.slice(0, 16)} tier=${tier}${vt}` +
      `${stepResults.length ? ` steps ${stepResults.map((s) => `${s.name}${s.code ? ' FAIL' : ' ok'}`).join(', ')}` : ''}` +
      `${summary.knownHits.length ? ` (${summary.knownHits.length} known failure(s))` : ''}${inventory ? ` G1 ${inventory.ok ? `ok ${inventory.frozen}/${inventory.frozen}` : `SHRANK (${inventory.missing?.length ?? '?'} missing)`}` : ''} wall ${(wallS / 60).toFixed(1)} min result=${resultFile}`;
    console.log('\n' + line);
    for (const f of summary.failures.slice(0, 30)) console.log(`  FAILED ${f.file}: ${f.test}`);
    for (const s of stepFailures) console.log(`  FAILED step ${s.name} (exit ${s.code})${s.log ? `: ${s.log}` : ''}`);
    fs.appendFileSync(log, `\n${line}\n`);
    return pass ? 0 : 1;
  } finally {
    releaseSnap();
    handle.release();
  }
}

/** The environment of a run: the caller's, with the tier fixed and (full / reference) the sample knobs removed. */
export function runEnv({ tier, emuTier, reference = false, idle = false, extra = {} }) {
  const env = { ...process.env };
  if (tier === 'full' || tier === 'exhaustive') {
    for (const k of SAMPLE_KNOBS) {
      if (env[k] !== undefined) console.error(`[check] ${k}=${env[k]} ignored: the ${tier} tier runs its own sample sizes`);
      delete env[k];
    }
  }
  if (reference) {
    // where the caches live is not a speed-up switch: keep it (with every cache off, little is written there)
    for (const k of Object.keys(env)) if (SPEEDUP_SWITCH.test(k) && k !== 'AOS_CACHE_DIR' && k !== 'AOS_CACHE_MAX_GB') delete env[k];
    env.AOS_REFERENCE = '1';
    env.AOS_CACHE = 'off';
    env.AOS_EMU_RENDER = 'always';
  }
  if (tier === 'exhaustive') {
    env.FUSE_FULL = '1';
    env.QOL_FUZZ = '5000';
  }
  env.AOS_TEST_TIER = tier;
  env.AOS_EMU_TIER = emuTier;
  if (idle) env.AOS_EMU_SLOTS = env.AOS_EMU_SLOTS ?? '2';
  return { ...env, ...extra };
}

const intFlag = (v, d) => (v === undefined || v === true ? d : Math.max(1, Number.parseInt(v, 10) || d));

// ------------------------------------------------------------------------------------------------ commands
async function cmdFull(flags, passthrough, { reference = false } = {}) {
  const idle = !!flags.idle;
  const exhaustive = !!flags.exhaustive && !reference;
  const base = idle ? WEIGHTS['check:full --idle'] : WEIGHTS['check:full'];
  const workers = intFlag(flags.workers, base);
  const weight = Math.min(3, Math.max(base, workers)); // a worker is a lane of the cpu pool
  const tier = exhaustive ? 'exhaustive' : 'full';
  const env = runEnv({ tier, emuTier: 'full', reference, idle });
  return runCheck({
    cmd: reference ? 'reference' : 'full',
    tier: reference ? 'full (reference: every cache and speed-up off)' : tier,
    weight,
    workers,
    env,
    variant: null,
    flags,
    passthrough,
    stampAs: 'full',
    // G1 on the run's own report: the full tier (and the reference run) must run every frozen test; the exhaustive
    // tier renames its sampled tests (every seed in the name), so it is checked by tests/tier-inventory.test.ts alone
    plan: async () => ({ files: null, reasons: [], inventory: tier === 'full' }),
  });
}

async function cmdQuick(flags, passthrough) {
  const tsc = !flags['no-tsc'];
  const qWorkers = intFlag(flags.workers, 1);
  const weight = Math.min(3, Math.max(WEIGHTS['check:quick'], qWorkers) + (tsc ? WEIGHTS.tsc : 0));
  // --emu: the selected emulator tests too, at the quick emulator tier (600-frame fights with an early stop, loaded fight
  // starts; tools/emu/tier.mjs); by default check:quick runs in a snapshot without the runner, so they skip
  const emu = !!flags.emu;
  const env = runEnv({ tier: 'quick', emuTier: 'quick', extra: emu ? {} : { AOS_EMU_LANE: 'off' } });
  return runCheck({
    cmd: 'quick',
    tier: emu ? 'quick (with the emulator)' : 'quick',
    weight,
    workers: qWorkers,
    env,
    variant: flags['in-tree'] || emu ? null : 'noemu',
    flags,
    passthrough,
    stampAs: flags.files ? null : 'quick',
    plan: async ({ cwd, codeState }) => {
      let files;
      let reasons = [];
      let buildCheck = 'check';
      const extra = {};
      if (flags.files) {
        files = String(flags.files).split(',').map((f) => (f.startsWith('tests/') ? f : `tests/${f}`));
        reasons.push(`--files: ${files.join(', ')}`);
      } else if (flags.all) {
        files = null;
        reasons.push('--all: every file at the quick tier');
      } else {
        const full = stampOf('full');
        const quick = stampOf('quick');
        const base = flags.since === 'full' ? full : stampTime(quick) > stampTime(full) ? quick : full ?? quick;
        if (!base) {
          files = null;
          reasons.push('no green stamp yet (no green check:quick or check:full on this machine): every file at the quick tier');
        } else {
          const changed = diffStamps(base, codeState);
          const linkedChanged = linkedDiffers([full, quick], codeState);
          reasons.push(`${changed.length} file(s) changed since the green ${base.cmd} of ${base.time} (state ${String(base.state).slice(0, 16)})${changed.length ? ': ' + changed.slice(0, 12).join(', ') + (changed.length > 12 ? ', ...' : '') : ''}`);
          const sel = await selectTests({ changed, root: cwd, linkedChanged });
          files = sel.full ? null : sel.files;
          buildCheck = sel.buildCheck;
          reasons.push(...sel.reasons);
          if (sel.full) reasons.push('this change needs check:full before hand-off (docs/TESTING.md)');
          else if (!files.length) reasons.push('no test file depends on these changes');
          // the emulator matrices the same changes can affect (check:quick runs no emulator: they are due before hand-off)
          const mx = await selectMatrices({ changed, root: cwd, linkedChanged });
          const cmdLine = matrixCommand(mx, 'quick');
          extra.matricesDue = { ...mx, command: cmdLine };
          reasons.push(cmdLine ? `emulator matrices these changes can affect (before hand-off): ${cmdLine}` : 'no emulator matrix depends on these changes');
        }
      }
      const node = process.execPath;
      const steps = [
        { name: 'templates', cmd: [node, 'tools/build-diamond.mjs', buildCheck === 'check' ? '--check' : '--check-hashes'] },
        { name: 'alloc', cmd: [node, 'tools/re/diamond/ds-alloc-check.mjs'] },
      ];
      const parallel = tsc ? [{ name: 'tsc', cmd: [node, path.join(cwd, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json', '--noEmit'] }] : [];
      return { files, reasons, steps, parallel, extra };
    },
  });
}

async function cmdMod(args, flags, passthrough) {
  const ids = args.flatMap((a) => a.split(',')).map((s) => s.trim()).filter(Boolean);
  if (!ids.length) {
    console.error('usage: npm run check:mod -- <mod>[,<mod>] [--full-tier] [--matrix]');
    return 2;
  }
  const unknown = ids.filter(
    (id) =>
      !fs.existsSync(path.join(REPO, 'src', 'engines', 'diamond', 'templates', `${id}.json`)) &&
      !fs.existsSync(path.join(REPO, 'src', 'engines', 'diamond', 'mods', `${id}.ts`)) &&
      !fs.existsSync(path.join(REPO, 'src-asm', 'diamond', id)),
  );
  if (unknown.length) {
    console.error(`[check] no module or mod named ${unknown.join(', ')} (src-asm/diamond/<module>, src/engines/diamond/mods/<mod>.ts)`);
    return 2;
  }
  const tier = flags['full-tier'] ? 'full' : 'quick';
  const env = runEnv({ tier, emuTier: tier });
  const code = await runCheck({
    cmd: 'mod',
    tier: `${tier} (${ids.join(',')})`,
    weight: Math.min(3, Math.max(WEIGHTS['check:mod'], intFlag(flags.workers, WEIGHTS['check:mod']))),
    workers: intFlag(flags.workers, WEIGHTS['check:mod']),
    env,
    variant: null,
    flags,
    passthrough,
    stampAs: null,
    plan: async ({ cwd }) => {
      const sel = await selectTests({ changed: ids.map((id) => `src/engines/diamond/mods/${id}.ts`), root: cwd });
      const files = [...new Set([...sel.files, 'tests/diamond-pipeline.test.ts'])].sort();
      return { files, reasons: sel.reasons };
    },
  });
  if (code !== 0 || !flags.matrix) return code;
  // the matrix's own --tier: tools/emu/check-matrix.mjs decides which tiers it has; AOS_EMU_TIER carries the choice
  process.env.AOS_EMU_TIER = tier;
  return cmdMatrix(['--mods', ids.join(','), '--tier', tier], { ...flags, tier });
}

/**
 * The arguments check-matrix.mjs gets: the caller's, without the check's own options, with the tier explicit (--tier,
 * default full: never the shell's AOS_EMU_TIER) and the caller's paths absolute (the script runs in the snapshot).
 */
export function matrixArgs(raw, flags) {
  const tier = typeof flags.tier === 'string' ? flags.tier : 'full';
  return [...raw.filter((a, i) => a !== '--tier' && raw[i - 1] !== '--tier'), '--tier', tier]
    .filter((a, i, all) => a !== '--in-tree' && a !== '--quiet' && a !== '--label' && all[i - 1] !== '--label')
    .map((a, i, all) => (['--known', '--work'].includes(all[i - 1]) ? path.resolve(a) : a));
}

async function cmdMatrix(raw, flags) {
  const jobs = intFlag(flags.jobs, 1);
  const weight = Math.min(3, jobs * WEIGHTS['check:matrix-job']);
  diskOrExit();
  const { handle, waitedMs } = await takeSlots('matrix', weight, flags);
  let release = () => {};
  try {
    let cwd = REPO;
    if (!flags['in-tree']) {
      const s = await createSnapshot({ log: (l) => console.error(`[snapshot] ${l}`) });
      release = useSnapshot(s.dir);
      cwd = s.dir;
      console.error(`[check] matrix in snapshot ${s.dir} (state ${s.state.slice(0, 16)}${s.reused ? ', reused' : ''}); cpu weight ${weight}, slot wait ${Math.round(waitedMs / 1000)} s`);
    }
    const args = matrixArgs(raw, flags);
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(cwd, 'tools', 'emu', 'check-matrix.mjs'), ...args], { cwd, stdio: 'inherit', windowsHide: true });
      child.on('error', (e) => {
        console.error(`[check] ${e.message}`);
        resolve(2);
      });
      child.on('exit', (c) => resolve(c ?? 1));
    });
  } finally {
    release();
    handle.release();
    try {
      enforceCacheCap();
    } catch {
      /* best effort */
    }
  }
}

function lastResults() {
  let names = [];
  try {
    names = fs.readdirSync(resultsDir()).filter((f) => /^(full|reference|quick|mod)-\d{8}-\d{6}-\d+\.json$/.test(f) || /^matrix-.*\.json$/.test(f));
  } catch {
    return [];
  }
  const latest = new Map();
  for (const f of names) {
    const kind = f.split('-')[0];
    const t = fs.statSync(path.join(resultsDir(), f)).mtimeMs;
    if (!latest.has(kind) || latest.get(kind).t < t) latest.set(kind, { f, t });
  }
  return [...latest.values()].map(({ f }) => {
    try {
      return { file: path.join(resultsDir(), f), ...JSON.parse(fs.readFileSync(path.join(resultsDir(), f), 'utf8')) };
    } catch {
      return { file: path.join(resultsDir(), f) };
    }
  });
}

function cmdStatus() {
  console.log(slotStatus());
  console.log(checkDiskFloor().message);
  const snaps = listSnapshots();
  console.log(`snapshots in ${snapshotBase()}: ${snaps.length}`);
  for (const s of snaps) console.log(`  ${s.name}  created ${s.created ?? '(incomplete)'}${s.users.length ? `  in use by pid ${s.users.join(', ')}` : ''}`);
  for (const w of ['full', 'quick']) {
    const s = stampOf(w);
    console.log(`green ${w} stamp: ${s ? `state ${String(s.state).slice(0, 16)} by ${s.cmd} at ${s.time}` : '(none)'}`);
  }
  for (const r of lastResults()) {
    const verdict = r.pass === undefined ? (r.ok === undefined ? '?' : r.ok ? 'PASS' : 'FAIL') : r.pass ? 'PASS' : 'FAIL';
    console.log(`last ${r.cmd ?? path.basename(r.file)}: ${verdict}${r.partial ? ' (partial: narrowed by vitest arguments)' : ''} ${r.started ?? r.at ?? ''} state ${String(r.state ?? r.stateHash ?? '').slice(0, 16)} ${r.file}`);
  }
  const c = cacheStats();
  console.log(`cache ${c.root}: ${(c.totalBytes / 2 ** 20).toFixed(1)} MiB in ${c.files} file(s), cap ${(cacheCapBytes() / 2 ** 30).toFixed(1)} GiB`);
  console.log(`results ${resultsDir()}`);
  return 0;
}

function cmdCache(flags) {
  if (flags.clear !== undefined) {
    const busy = [...holders('cpu', { capacity: 8 }), ...holders('emu', { capacity: 8 })];
    if (busy.length && !flags.force) {
      console.error(`[check] not clearing while checks run (${busy.map((h) => `${h.label} pid ${h.pid}`).join('; ')}); add --force to clear anyway`);
      return 2;
    }
    const r = clearCache({ sub: typeof flags.clear === 'string' ? flags.clear : null });
    console.log(`cleared ${r.target} (${(r.freedBytes / 2 ** 20).toFixed(1)} MiB)`);
    return 0;
  }
  if (flags.enforce) {
    const r = enforceCacheCap();
    console.log(`removed ${r.removed} file(s) (${(r.freedBytes / 2 ** 20).toFixed(1)} MiB); now ${(r.totalBytes / 2 ** 20).toFixed(1)} MiB`);
    return 0;
  }
  const s = cacheStats();
  console.log(`cache ${s.root}: ${(s.totalBytes / 2 ** 20).toFixed(1)} MiB in ${s.files} file(s), cap ${(s.capBytes / 2 ** 30).toFixed(2)} GiB (AOS_CACHE_MAX_GB)`);
  for (const [k, v] of Object.entries(s.bySub).sort((a, b) => b[1].bytes - a[1].bytes)) console.log(`  ${k.padEnd(22)} ${(v.bytes / 2 ** 20).toFixed(1).padStart(9)} MiB  ${v.files} file(s)`);
  console.log(`clear: npm run check:cache -- --clear [<folder>]   (or delete ${s.root} while no check runs)`);
  return 0;
}

async function cmdSelect(flags) {
  const cur = stampTree(REPO, { cacheFile: path.join(snapshotBase(), 'hash-cache.json') });
  const full = stampOf('full');
  const quick = stampOf('quick');
  const base = flags.since === 'full' ? full : stampTime(quick) > stampTime(full) ? quick : full ?? quick;
  console.log(`state ${cur.state.slice(0, 16)}`);
  if (!base) {
    console.log('no green stamp yet: check:quick would run every file at the quick tier');
    return 0;
  }
  const changed = diffStamps(base, cur);
  console.log(`since the green ${base.cmd} of ${base.time}: ${changed.length} file(s) changed`);
  for (const c of changed) console.log(`  ${c}`);
  cur.linkedAll = cur.linkedSignature;
  const sel = await selectTests({ changed, root: REPO, linkedChanged: linkedDiffers([full, quick], cur) });
  for (const r of sel.reasons) console.log(`  ${r}`);
  console.log(sel.full ? 'selection: every file (and check:full is due)' : `selection (${sel.files.length}): ${sel.files.join(' ') || '(none)'}`);
  console.log(`templates: ${sel.buildCheck === 'check' ? 'full rebuild check (--check)' : 'hash check (--check-hashes)'}`);
  const mx = await selectMatrices({ changed, root: REPO, linkedChanged: linkedDiffers([full, quick], cur) });
  for (const r of mx.reasons) console.log(`  ${r}`);
  console.log(`emulator matrices: ${matrixCommand(mx, 'quick') ?? '(none)'}`);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const { cmd, args, flags, passthrough, raw } = parseArgs(argv);
  switch (cmd) {
    case 'quick':
      return cmdQuick(flags, passthrough);
    case 'mod':
      return cmdMod(args, flags, passthrough);
    case 'full':
      return cmdFull(flags, passthrough);
    case 'reference':
      return cmdFull(flags, passthrough, { reference: true });
    case 'matrix':
      return cmdMatrix(raw, flags);
    case 'status':
      return cmdStatus();
    case 'cache':
      return cmdCache(flags);
    case 'select':
      return cmdSelect(flags);
    default:
      console.error('usage: node tools/check/check.mjs quick|mod <ids>|full|reference|matrix|status|cache|select [options] [-- vitest args]  (docs/TESTING.md)');
      return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`[check] ${e.stack || e.message}`);
      process.exit(2);
    },
  );
}
