#!/usr/bin/env node
// tools/check/inventory.mjs - guardrail G1 for the tiers: the frozen inventory of the full tier (docs/TESTING.md
// section 3; docs/speedup/PLAN.md section 5 and rank 17; user decision D3: the full tier stays exactly today's tests).
//
// tests/inventory/full-tier.json holds every test ID the full tier runs and every parameter it runs them with (the
// sample sizes of tests/tier.ts FULL, the emulator budgets and seeds of tools/emu/tier.mjs EMU_FULL). It is checked in
// two places, and either fails when the full tier shrank (a frozen test no longer registered, renamed, or not run):
//   * tests/tier-inventory.test.ts, in every full-tier run with the ROM and the emulator: the parameters, and a
//     collection of the full tier (vitest list) against the frozen IDs;
//   * check:full and check:reference (tools/check/check.mjs), on the run's own report: every frozen test passed or
//     failed (ran), none missing or skipped.
// New tests are reported, never a failure; record them with `write` once they belong to the full tier.
//
//   node tools/check/inventory.mjs collect [--json <out.json>]   what the full tier registers now (vitest list with
//                                                                AOS_TEST_TIER=full, the sample-size knobs removed);
//                                                                needs AOS_ROM and the emulator runner, else the ROM
//                                                                and emulator tests are not registered
//   node tools/check/inventory.mjs check [--report <vitest.json> | --list <list.json>]
//                                                                the frozen inventory against a full run's JSON report
//                                                                or a collection (default: collect now). Exit 1 = shrank
//   node tools/check/inventory.mjs write [--list <list.json> | --report <vitest.json>]
//                                                                rewrites the frozen inventory (default: collect now)
//                                                                with the current FULL parameters. Only after a
//                                                                deliberate change of the full tier; review the diff.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
export const INVENTORY_REL = 'tests/inventory/full-tier.json';
export const INVENTORY_SCHEMA = 1;
const SAMPLE_KNOBS = ['E2E_RANDOM', 'RELINK_FUZZ', 'QOL_FUZZ', 'FUSE_FULL'];

/** "tests/<file>" from any spelling of a test file's path. */
export function relTestFile(name) {
  const p = String(name).replace(/\\/g, '/');
  const i = p.lastIndexOf('/tests/');
  return i >= 0 ? p.slice(i + 1) : p.startsWith('tests/') ? p : `tests/${path.basename(p)}`;
}

/** Numbers repeated IDs (#2, #3, ... as tools/check/compare-reports.mjs does) and groups them by file. */
function byFile(entries) {
  const files = {};
  const seen = new Map();
  for (const [file, name] of entries) {
    const id = `${file} > ${name}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    (files[file] ??= []).push(n > 1 ? `${name} #${n}` : name);
  }
  return files;
}

/** IDs from a `vitest list --json` collection: { file: [names] }. */
export function idsFromList(list) {
  return byFile(list.map((t) => [relTestFile(t.file), t.name]));
}

/** IDs of the tests that ran (passed or failed) in a vitest JSON report: { file: [names] }. */
export function idsFromReport(report) {
  const entries = [];
  for (const tr of report.testResults ?? []) {
    const file = relTestFile(tr.name);
    for (const a of tr.assertionResults ?? []) {
      if (a.status !== 'passed' && a.status !== 'failed') continue;
      entries.push([file, [...(a.ancestorTitles ?? []), a.title].join(' > ')]);
    }
  }
  return byFile(entries);
}

export function readInventory(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, INVENTORY_REL), 'utf8'));
}

/**
 * The frozen IDs against current ones: { ok, missing: [id], added: [id], counts }. ok = nothing frozen is missing
 * (new tests are fine: the full tier may grow).
 */
export function compareInventory(frozenFiles, currentFiles) {
  const cur = new Set(Object.entries(currentFiles).flatMap(([f, names]) => names.map((n) => `${f} > ${n}`)));
  const frozen = new Set(Object.entries(frozenFiles).flatMap(([f, names]) => names.map((n) => `${f} > ${n}`)));
  const missing = [...frozen].filter((id) => !cur.has(id));
  const added = [...cur].filter((id) => !frozen.has(id));
  return { ok: missing.length === 0, missing, added, counts: { frozen: frozen.size, current: cur.size } };
}

/** The parameters of the full tier as the code defines them now (tests/tier.ts FULL, tools/emu/tier.mjs EMU_FULL). */
export async function currentParams(root = ROOT) {
  const t = await import(pathToFileURL(path.join(root, 'tests', 'tier.ts')).href);
  const e = await import(pathToFileURL(path.join(root, 'tools', 'emu', 'tier.mjs')).href);
  return JSON.parse(JSON.stringify({ test: t.FULL, emu: e.EMU_FULL }));
}

/**
 * Collects the full tier with `vitest list` (1 worker): [{ name, file }]. The child runs with AOS_TEST_TIER=full and
 * AOS_EMU_TIER=full and without the sample-size knobs or vitest's own worker variables.
 */
export function collectFullTier({ root = ROOT, out = null, log = null } = {}) {
  const file = out ?? path.join(os.tmpdir(), `aos-inventory-${process.pid}-${Date.now()}.json`);
  const env = { ...process.env, AOS_TEST_TIER: 'full', AOS_EMU_TIER: 'full' };
  for (const k of SAMPLE_KNOBS) delete env[k];
  for (const k of Object.keys(env)) if (/^VITEST/.test(k) || k === 'TEST' || k === 'NODE_ENV') delete env[k];
  const args = [path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'list', `--json=${file.replace(/\\/g, '/')}`, '--maxWorkers=1', '--minWorkers=1'];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let text = '';
    const keep = (c) => {
      text = (text + c).slice(-20000);
      log?.(String(c));
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', reject);
    child.on('exit', (code) => {
      let list = null;
      try {
        list = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        list = null;
      }
      if (!out) fs.rmSync(file, { force: true });
      if (code !== 0 || !Array.isArray(list)) reject(new Error(`vitest list exited ${code}${list ? '' : ' without a list'}:\n${text.slice(-4000)}`));
      else if (/There were unhandled errors during test collection|Collect Error/.test(text)) reject(new Error(`vitest list: errors during collection:\n${text.slice(-4000)}`));
      else resolve(list);
    });
  });
}

/** Writes the frozen inventory: the parameters now and the given IDs. */
export async function writeInventory(files, { root = ROOT, source } = {}) {
  const params = await currentParams(root);
  const sorted = Object.fromEntries(Object.keys(files).sort().map((f) => [f, files[f]]));
  const total = Object.values(sorted).reduce((s, n) => s + n.length, 0);
  const doc = {
    schema: INVENTORY_SCHEMA,
    about: 'The frozen full tier (guardrail G1, docs/TESTING.md section 3): every test ID the full tier runs and its parameters. tests/tier-inventory.test.ts and check:full fail when a frozen test is no longer run. Rewrite only after a deliberate change of the full tier: node tools/check/inventory.mjs write',
    written: new Date().toISOString(),
    source: source ?? null,
    params,
    counts: { tests: total, files: Object.keys(sorted).length, perFile: Object.fromEntries(Object.entries(sorted).map(([f, n]) => [f, n.length])) },
    files: sorted,
  };
  const target = path.join(root, INVENTORY_REL);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(doc, null, 1) + '\n');
  return { target, total, files: Object.keys(sorted).length };
}

/** The lines a check prints for a comparison (at most `max` IDs per kind). */
export function describeComparison(r, { max = 40 } = {}) {
  const lines = [`G1 full-tier inventory: ${r.counts.frozen} frozen, ${r.counts.current} now; ${r.missing.length} missing, ${r.added.length} new`];
  for (const id of r.missing.slice(0, max)) lines.push(`  MISSING (the full tier shrank): ${id}`);
  if (r.missing.length > max) lines.push(`  ... ${r.missing.length - max} more missing`);
  for (const id of r.added.slice(0, Math.min(max, 10))) lines.push(`  new (not frozen yet): ${id}`);
  if (r.added.length > 10) lines.push(`  ... ${r.added.length - 10} more new; record them with: node tools/check/inventory.mjs write`);
  return lines;
}

async function main(argv) {
  const cmd = argv[0];
  const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const fromArgs = async () => {
    if (opt('--report')) return idsFromReport(JSON.parse(fs.readFileSync(path.resolve(opt('--report')), 'utf8')));
    if (opt('--list')) return idsFromList(JSON.parse(fs.readFileSync(path.resolve(opt('--list')), 'utf8')));
    if (!process.env.AOS_ROM) console.error('[inventory] AOS_ROM is not set: the ROM tests are not registered and will show as missing');
    return idsFromList(await collectFullTier());
  };
  if (cmd === 'collect') {
    const list = await collectFullTier({ out: opt('--json') ? path.resolve(opt('--json')) : null });
    if (!opt('--json')) console.log(JSON.stringify(list, null, 1));
    else console.log(`${list.length} tests collected -> ${path.resolve(opt('--json'))}`);
    return 0;
  }
  if (cmd === 'check') {
    const inv = readInventory();
    const r = compareInventory(inv.files, await fromArgs());
    const params = await currentParams();
    const paramsOk = JSON.stringify(params) === JSON.stringify(inv.params);
    for (const l of describeComparison(r)) console.log(l);
    console.log(paramsOk ? 'parameters: the frozen full tier' : `parameters DIFFER from the frozen full tier:\n  frozen ${JSON.stringify(inv.params)}\n  now    ${JSON.stringify(params)}`);
    return r.ok && paramsOk ? 0 : 1;
  }
  if (cmd === 'write') {
    const source = opt('--report') ? `report ${path.basename(opt('--report'))}` : opt('--list') ? `list ${path.basename(opt('--list'))}` : 'vitest list (full tier)';
    const r = await writeInventory(await fromArgs(), { source });
    console.log(`wrote ${r.target}: ${r.total} tests in ${r.files} files`);
    return 0;
  }
  console.error('usage: node tools/check/inventory.mjs collect [--json f] | check [--report f | --list f] | write [--list f | --report f]');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e.stack || e.message);
      process.exit(2);
    },
  );
}
