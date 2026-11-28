#!/usr/bin/env node
// tools/emu/scripts/boot-reuse-check.mjs - one-time equivalence proof of boot reuse (docs/speedup/PLAN.md rank 5,
// guardrail G7): a scenario that starts from a reused boot (newGameToControl { reuse: true }: savestate + runnerstate
// of the first boot of that ROM in the process) must give exactly what it gives after a real boot.
//
// Per case, in this process: (1) boot reuse off - a real boot; (2) reuse on, first boot of the ROM - a real boot that
// is kept; (3) reuse on again - the kept boot is loaded. The normalized reports (timings, versions and render
// statistics removed; frame numbers, watchdog and SWI counts, logs, events, slot maxima kept), every PNG and every
// value read after the boot (run.mjs read log) of (3) must equal those of (1), and (2) as well.
// Cases: `gym` - one gym fight with the DiamondSoul checks (diamond-all-smoke.mjs, Manticore, 600 frames, on
// all-vanilla.gba) and `combo` - one ruleset combo (ruleset-smoke.mjs combo, Creaking Skull, 600 frames, on
// rs-424242-gym.gba).
//
//   node tools/emu/scripts/boot-reuse-check.mjs --dir <dir with all-vanilla.gba and rs-424242-gym.gba> [--cases gym,combo]
//   (sampling-equivalence.mjs --build-roms builds both ROMs.)
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { bootReuseStats } from './aos-flow.mjs';
import { safeOutDir } from './juliusTwin-lib.mjs';

const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const VOLATILE = new Set(['seconds', 'ms', 'fps', 'runnerVersion', 'render']);
const normalize = (v) => (Array.isArray(v) ? v.map(normalize) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.has(k)).map(([k, x]) => [k, normalize(x)])) : v);

const CASES = {
  gym: { rom: 'all-vanilla.gba', run: async (rom, out) => (await import('./diamond-all-smoke.mjs')).runAllSmoke({ rom, out, targets: 'manticore', 'fight-frames': 600 }) },
  combo: { rom: 'rs-424242-gym.gba', run: async (rom, out) => (await import('./ruleset-smoke.mjs')).runRulesetSmoke({ parts: ['combo'], dir: path.dirname(rom), out, seeds: [424242], comboFrames: 600, targets: ['creakingSkull'] }) },
};

function pngs(dir) {
  const out = {};
  for (const f of fs.readdirSync(dir, { recursive: true })) if (/\.png$/i.test(f)) out[f] = sha1(fs.readFileSync(path.join(dir, f)));
  return out;
}

async function once(c, rom, out, reuse) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const saved = { r: process.env.AOS_EMU_BOOT_REUSE, l: process.env.AOS_EMU_READLOG, s: process.env.AOS_EMU_STATE_CACHE, v: process.env.AOS_EMU_VERDICT_CACHE };
  process.env.AOS_EMU_BOOT_REUSE = reuse ? '1' : '0';
  process.env.AOS_EMU_READLOG = '1';
  // this proof is about the in-process reuse: no stored boot from an earlier process, no reused verdict
  // (tools/emu/cache/emu-cache-check.mjs proves the persistent states and the verdict cache)
  process.env.AOS_EMU_STATE_CACHE = 'off';
  process.env.AOS_EMU_VERDICT_CACHE = 'off';
  AosEmu.logged.length = 0;
  const before = { ...bootReuseStats };
  const t0 = Date.now();
  let report;
  try {
    report = await c.run(rom, out);
  } catch (e) {
    report = { error: e.stack || e.message };
  } finally {
    for (const [k, v] of [['AOS_EMU_BOOT_REUSE', saved.r], ['AOS_EMU_READLOG', saved.l], ['AOS_EMU_STATE_CACHE', saved.s], ['AOS_EMU_VERDICT_CACHE', saved.v]]) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const after = AosEmu.logged.splice(0).map((e) => e.readLog.slice(e.readLog.indexOf('boot-end') + 1));
  return {
    ms: Date.now() - t0, pass: !!report?.pass, error: report?.error, report: JSON.stringify(normalize(report)), pngs: pngs(out),
    log: after.flatMap((l, i) => l.map((x) => `${i} ${x}`)), stored: bootReuseStats.stored - before.stored, reused: bootReuseStats.reused - before.reused,
  };
}

export async function bootReuseCheck({ dir, cases = Object.keys(CASES) }) {
  const results = [];
  for (const name of cases) {
    const c = CASES[name];
    const rom = path.join(dir, c.rom);
    if (!fs.existsSync(rom)) {
      results.push({ case: name, pass: false, error: `no ROM ${rom}` });
      continue;
    }
    const out = path.join(dir, `brc-${name}`);
    const fresh = await once(c, rom, out, false);
    const kept = await once(c, rom, out, true);
    const reused = await once(c, rom, out, true);
    fs.rmSync(out, { recursive: true, force: true });
    const cmp = (x) => ({ report: x.report === fresh.report, pngs: JSON.stringify(x.pngs) === JSON.stringify(fresh.pngs), reads: x.log.length === fresh.log.length && x.log.every((l, i) => l === fresh.log[i]) });
    const k = cmp(kept);
    const r = cmp(reused);
    results.push({
      case: name,
      pass: fresh.pass && kept.pass && reused.pass && Object.values(k).every(Boolean) && Object.values(r).every(Boolean) && kept.stored >= 1 && reused.reused >= 1,
      scenarioPassed: [fresh.pass, kept.pass, reused.pass],
      keptVsFresh: k,
      reusedVsFresh: r,
      boots: { stored: kept.stored, reused: reused.reused },
      reads: fresh.log.length,
      pngs: Object.keys(fresh.pngs).length,
      seconds: [fresh.ms, kept.ms, reused.ms].map((m) => Math.round(m / 100) / 10),
      errors: [fresh.error, kept.error, reused.error].filter(Boolean).map((e) => e.split('\n')[0]),
    });
    console.log(JSON.stringify(results.at(-1)));
  }
  return { pass: results.every((r) => r.pass), results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  if (!opt('--dir')) {
    console.error('usage: boot-reuse-check.mjs --dir <dir with all-vanilla.gba and rs-424242-gym.gba> [--cases gym,combo]');
    process.exit(1);
  }
  bootReuseCheck({ dir: safeOutDir(opt('--dir')), cases: opt('--cases', Object.keys(CASES).join(',')).split(',') }).then((r) => {
    console.log(JSON.stringify({ pass: r.pass, cases: r.results.map((x) => `${x.case}: ${x.pass ? 'PASS' : 'FAIL'}`) }));
    process.exitCode = r.pass ? 0 : 2;
  }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
