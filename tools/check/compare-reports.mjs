#!/usr/bin/env node
// tools/check/compare-reports.mjs - guardrail G1, inventory parity (docs/speedup/PLAN.md section 5; docs/TESTING.md):
// two vitest JSON reports must hold the same test IDs with the same status (passed / failed / skipped / todo).
//
//   node tools/check/compare-reports.mjs <reference.json> <candidate.json> [--allow-skip <regex>] [--files <regex>]
//                                        [--ignore-status] [--json]
//
// A test ID is "<file relative to the project root, from tests/ on> > <ancestor titles> > <title>", so reports made in
// a snapshot and in the tree compare directly. --allow-skip: tests whose ID matches may be skipped in the candidate
// although they ran in the reference (a tier's declared skips; nothing else). --files: compare only files whose path
// matches. --ignore-status: compare the inventory only. Exit 0 = parity, 1 = a difference (listed), 2 = usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Normalizes a vitest test-file path: from "tests/" on, with forward slashes. */
export function relTestFile(name) {
  const p = String(name).replace(/\\/g, '/');
  const i = p.lastIndexOf('/tests/');
  return i >= 0 ? p.slice(i + 1) : p.startsWith('tests/') ? p : path.basename(p);
}

/** Map of test ID -> status from a vitest JSON report (the --reporter=json format). */
export function inventory(report, { files } = {}) {
  const out = new Map();
  const seen = new Map();
  for (const tr of report.testResults ?? []) {
    const file = relTestFile(tr.name);
    if (files && !files.test(file)) continue;
    const results = tr.assertionResults ?? [];
    if (!results.length) out.set(`${file} > (file)`, tr.status === 'failed' ? 'failed' : tr.status ?? 'unknown'); // a file that failed to load
    for (const a of results) {
      const id = [file, ...(a.ancestorTitles ?? []), a.title].join(' > ');
      const n = (seen.get(id) ?? 0) + 1; // the same title twice in one block
      seen.set(id, n);
      out.set(n > 1 ? `${id} #${n}` : id, a.status === 'pending' ? 'skipped' : a.status);
    }
  }
  return out;
}

export function compareInventories(ref, cand, { allowSkip = null, ignoreStatus = false } = {}) {
  const missing = [];
  const extra = [];
  const status = [];
  const allowedSkips = [];
  for (const [id, s] of ref) {
    if (!cand.has(id)) {
      missing.push(id);
      continue;
    }
    const c = cand.get(id);
    if (ignoreStatus || c === s) continue;
    if (c === 'skipped' && allowSkip && allowSkip.test(id)) {
      allowedSkips.push(id);
      continue;
    }
    status.push({ id, reference: s, candidate: c });
  }
  for (const id of cand.keys()) if (!ref.has(id)) extra.push(id);
  return { ok: !missing.length && !extra.length && !status.length, missing, extra, status, allowedSkips, counts: { reference: ref.size, candidate: cand.size } };
}

function count(inv) {
  const c = {};
  for (const s of inv.values()) c[s] = (c[s] ?? 0) + 1;
  return Object.entries(c)
    .map(([k, v]) => `${v} ${k}`)
    .join(', ');
}

function main(argv) {
  const pos = argv.filter((a, i) => !a.startsWith('--') && !['--allow-skip', '--files'].includes(argv[i - 1]));
  if (pos.length !== 2) {
    console.error('usage: node tools/check/compare-reports.mjs <reference.json> <candidate.json> [--allow-skip <regex>] [--files <regex>] [--ignore-status] [--json]');
    return 2;
  }
  const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const files = opt('--files') ? new RegExp(opt('--files')) : undefined;
  const ref = inventory(JSON.parse(fs.readFileSync(pos[0], 'utf8')), { files });
  const cand = inventory(JSON.parse(fs.readFileSync(pos[1], 'utf8')), { files });
  const r = compareInventories(ref, cand, { allowSkip: opt('--allow-skip') ? new RegExp(opt('--allow-skip')) : null, ignoreStatus: argv.includes('--ignore-status') });
  if (argv.includes('--json')) {
    console.log(JSON.stringify(r, null, 1));
    return r.ok ? 0 : 1;
  }
  console.log(`reference: ${ref.size} tests (${count(ref)})`);
  console.log(`candidate: ${cand.size} tests (${count(cand)})`);
  for (const id of r.missing) console.log(`  MISSING in candidate: ${id}`);
  for (const id of r.extra) console.log(`  EXTRA in candidate:   ${id}`);
  for (const s of r.status) console.log(`  STATUS ${s.reference} -> ${s.candidate}: ${s.id}`);
  if (r.allowedSkips.length) console.log(`  ${r.allowedSkips.length} declared skip(s) allowed by --allow-skip`);
  console.log(r.ok ? 'G1 parity: OK (same test IDs, same status)' : `G1 parity: DIFFERENT (${r.missing.length} missing, ${r.extra.length} extra, ${r.status.length} status changes)`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
