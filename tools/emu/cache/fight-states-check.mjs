#!/usr/bin/env node
// tools/emu/cache/fight-states-check.mjs - the one-time equivalence proofs of the emulator tiers (docs/speedup/PLAN.md
// ranks 17 and 18, guardrail G7; docs/EMULATOR-TESTS.md 14.4). Re-run it when the runner, mGBA, Node, gym-matrix.mjs,
// diamond-all-smoke.mjs, tools/emu/tier.mjs or the fight-start state cache changes. Every step is its own Node process
// on a private cache folder under --dir (deleted at the end); the scenario is the real all-mods smoke
// (diamond-all-smoke.mjs runAllSmoke) on the all-vanilla test ROM, with the verdict cache off.
//
//   fight   rank 18: the quick tier with the fight-start state cache off (the reference), then cold (every walk-in
//           live and stored), warm (every walk-in loaded from the stored fight start, in a new process) and verify
//           (live, compared with the stored ones). The report (normalized, timings out) and every screenshot must be
//           the reference's: a run that loads its fight starts is the run that walks in.
//   tiers   rank 17: the same targets in the full tier and in the quick tier: both pass; in the quick tier the capped
//           fights stop early (at most 600 frames), the long fights (Balore, Headhunter) keep their budget; the full tier
//           runs every budget.
//   old     the full tier is unchanged: with --old <dir> (a copy of tools/emu and tools/lib from before a change, e.g.
//           before the tiers), the full tier of the current scripts and of the old ones must give the same report, the
//           same screenshots, the same values read and the same command stream.
//
//   node tools/emu/cache/fight-states-check.mjs --dir <scratch dir outside the project> [--build-roms]
//        [--cases fight,tiers,old] [--old <dir holding tools/emu and tools/lib>] [--targets legion,balore,death,graham]
//   (ROM: all-vanilla.gba + .json from diamond-all-roms.mjs --build vanilla; --build-roms makes it)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOLS_EMU = path.resolve(HERE, '..');
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const ROM = 'all-vanilla.gba';

// ------------------------------------------------------------------------------------------------ child

async function child(spec) {
  const { emuDir, romDir, out, targets, fightFrames } = spec;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const run = await import(pathToFileURL(path.join(emuDir, 'run.mjs')).href);
  const vc = await import(pathToFileURL(path.join(TOOLS_EMU, 'cache', 'verdict-cache.mjs')).href);
  const mod = await import(pathToFileURL(path.join(emuDir, 'scripts', 'diamond-all-smoke.mjs')).href);
  let fights = null;
  try {
    fights = (await import(pathToFileURL(path.join(emuDir, 'cache', 'fight-states.mjs')).href)).fightStats;
  } catch {
    fights = null; // an old tree without the cache
  }
  const t0 = Date.now();
  let report;
  let error = null;
  try {
    report = await mod.runAllSmoke({ rom: path.join(romDir, ROM), out, targets, fightFrames });
  } catch (e) {
    error = e.stack || e.message;
  }
  const ms = Date.now() - t0;
  const pngs = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.png$/i.test(e.name)) pngs[path.relative(out, p)] = sha1(fs.readFileSync(p));
    }
  };
  walk(out);
  const cmp = report ? vc.comparable(vc.toPlaceholders(report, [['out', out], ['romDir', romDir]])) : null;
  const emus = run.AosEmu.logged ?? [];
  const reads = emus.map((e) => (e.readLog ?? []).join('\n')).join('\n#\n');
  // (paths normalized: the output and ROM folders, and the per-process folder of the kept boots)
  const norm = (cmd) => cmd.replaceAll(out, '<out>').replaceAll(romDir, '<rom>').replace(/emu-boot-run[\\/][^\\/"]+/g, 'emu-boot-run/<process>');
  const transcript = emus.map((e) => (e.transcript ?? []).map((t) => `${norm(t.cmd)} ${t.ok} ${t.frame}`).join('\n')).join('\n#\n');
  const targetsOut = (report?.targets ?? []).map((t) => ({ id: t.id, pass: t.pass, ds: t.ds?.ok, quick: t.ds?.quick ?? null, ticks: t.ds?.ticks, samples: t.ds?.last?.done ?? null }));
  return { ms, error, pass: !!report?.pass, cmp: cmp && sha1(cmp), cmpText: cmp, pngs, reads: sha1(reads), transcript: sha1(transcript), commands: transcript.split('\n').length, targets: targetsOut, fights: fights && structuredClone(fights), frames: report?.emulator?.frames ?? null };
}

// ------------------------------------------------------------------------------------------------ parent

function step(o, env, label, { emuDir = TOOLS_EMU } = {}) {
  const out = path.join(o.dir, 'out', 'run'); // one output folder name for every step
  const spec = { emuDir, romDir: o.dir, out, targets: o.targets, fightFrames: o.fightFrames };
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', JSON.stringify(spec)], {
    env: { ...process.env, AOS_CACHE_DIR: o.cacheDir, AOS_EMU_READLOG: '1', AOS_EMU_VERDICT_CACHE: 'off', AOS_EMU_STATE_CACHE: 'off', AOS_EMU_CACHE_VERIFY_RATE: '0', AOS_EMU_CACHE_QUIET: '1', AOS_EMU_REPRO: '0', ...env },
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true,
  });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('{"child":'));
  if (!line) throw new Error(`${label}: child failed (${r.status}): ${(r.stderr || '').slice(-3000)}`);
  const res = JSON.parse(line).child;
  res.label = label;
  console.log(JSON.stringify({ step: label, seconds: res.ms / 1000, pass: res.pass, error: res.error?.split('\n')[0] ?? null, frames: res.frames, commands: res.commands, pngs: Object.keys(res.pngs).length, fights: res.fights, targets: res.targets.map((t) => `${t.id}:${t.pass && t.ds ? 'ok' : 'FAIL'}${t.quick ? ` ran ${t.quick.ran}/${t.quick.budget}${t.quick.earlyStop ? ' early' : ''}` : ''}`).join(' ') }));
  return res;
}

const same = (a, b) => ({ report: a.cmp === b.cmp, pngs: JSON.stringify(a.pngs) === JSON.stringify(b.pngs) });
const allSame = (a, b) => Object.values(same(a, b)).every(Boolean);
const firstDiff = (a, b) => {
  if (a.cmpText === b.cmpText) return null;
  const x = a.cmpText ?? '';
  const y = b.cmpText ?? '';
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return { at: i, a: x.slice(Math.max(0, i - 120), i + 120), b: y.slice(Math.max(0, i - 120), i + 120) };
};

const CASES = {
  fight(o) {
    const q = { AOS_EMU_TIER: 'quick' };
    const ref = step(o, { ...q, AOS_EMU_FIGHT_STATES: 'off' }, 'fight-reference (quick, walk-ins live, no cache)');
    const cold = step(o, { ...q, AOS_EMU_FIGHT_STATES: 'use' }, 'fight-cold (quick, walk-ins live, stored)');
    const warm = step(o, { ...q, AOS_EMU_FIGHT_STATES: 'use' }, 'fight-warm (quick, fight starts loaded)');
    const verify = step(o, { ...q, AOS_EMU_FIGHT_STATES: 'verify' }, 'fight-verify (quick, live, compared)');
    const n = ref.targets.length;
    return {
      checks: {
        referencePasses: ref.pass,
        coldStoredEveryWalkIn: cold.fights?.stored === n && cold.fights?.hit === 0,
        warmLoadedEveryFightStart: warm.fights?.hit === n && warm.fights?.miss === 0 && warm.commands < cold.commands,
        verifyComparedEvery: verify.fights?.verified === n && verify.fights?.mismatch === 0,
        coldEqualsReference: allSame(cold, ref),
        warmEqualsReference: allSame(warm, ref),
        verifyEqualsReference: allSame(verify, ref),
        // the runner was left exactly where the walk-in left it: the same final frame number
        warmSameFinalFrame: warm.frames === ref.frames,
      },
      detail: { cold: same(cold, ref), warm: same(warm, ref), verify: same(verify, ref), warmDiff: firstDiff(warm, ref) },
      seconds: { reference: ref.ms / 1000, cold: cold.ms / 1000, warm: warm.ms / 1000, verify: verify.ms / 1000 },
      commands: { reference: ref.commands, warm: warm.commands },
    };
  },
  tiers(o) {
    const full = step(o, { AOS_EMU_TIER: 'full' }, 'tiers-full');
    const quick = step(o, { AOS_EMU_TIER: 'quick', AOS_EMU_FIGHT_STATES: 'off' }, 'tiers-quick');
    const cap = (t) => !o.longFights.includes(t.id);
    return {
      checks: {
        fullPasses: full.pass,
        quickPasses: quick.pass,
        fullHasNoQuickFields: full.targets.every((t) => t.quick === null),
        quickCappedFightsStoppedEarly: quick.targets.filter(cap).every((t) => t.quick && t.quick.budget <= 600 && t.quick.ran <= 600 && t.quick.earlyStop),
        longFightsKeepTheirBudget: quick.targets.filter((t) => !cap(t)).every((t) => t.quick && t.quick.budget === o.fightFrames && t.quick.ran === o.fightFrames && !t.quick.earlyStop),
        quickFewerFrames: quick.frames < full.frames,
      },
      seconds: { full: full.ms / 1000, quick: quick.ms / 1000 },
      frames: { full: full.frames, quick: quick.frames },
      quick: quick.targets,
    };
  },
  old(o) {
    if (!o.old) return { checks: { oldTreeGiven: false }, note: 'pass --old <dir holding tools/emu and tools/lib from before the change>' };
    const oldEmu = path.join(path.resolve(o.old), 'tools', 'emu');
    const env = { AOS_EMU_TIER: 'full', AOS_RUNNER: o.runner };
    const cur = step(o, env, 'old-current (full tier, the current scripts)');
    const prev = step(o, env, 'old-previous (full tier, the old scripts)', { emuDir: oldEmu });
    return {
      checks: {
        bothPass: cur.pass && prev.pass,
        sameReport: cur.cmp === prev.cmp,
        sameScreenshots: JSON.stringify(cur.pngs) === JSON.stringify(prev.pngs),
        sameReads: cur.reads === prev.reads,
        sameCommandStream: cur.transcript === prev.transcript,
      },
      detail: firstDiff(cur, prev),
      seconds: { current: cur.ms / 1000, previous: prev.ms / 1000 },
      commands: { current: cur.commands, previous: prev.commands },
    };
  },
};

async function main(argv) {
  if (argv[0] === '--child') {
    const res = await child(JSON.parse(argv[1]));
    process.stdout.write(`${JSON.stringify({ child: res })}\n`);
    return 0;
  }
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  if (!opt('--dir')) {
    console.error('usage: fight-states-check.mjs --dir <scratch dir> [--build-roms] [--cases fight,tiers,old] [--old <dir>] [--targets a,b] [--fight-frames N]');
    return 1;
  }
  const { safeOutDir } = await import(pathToFileURL(path.join(TOOLS_EMU, 'scripts', 'juliusTwin-lib.mjs')).href);
  const { DEFAULT_RUNNER } = await import(pathToFileURL(path.join(TOOLS_EMU, 'run.mjs')).href);
  const dir = safeOutDir(opt('--dir'));
  if (argv.includes('--build-roms')) {
    const r = spawnSync(process.execPath, [path.join(TOOLS_EMU, 'scripts', 'diamond-all-roms.mjs'), '--out', dir, '--build', 'vanilla'], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    if (r.status !== 0) throw new Error('diamond-all-roms.mjs failed');
  }
  const o = {
    dir,
    cacheDir: path.join(dir, 'cache'),
    targets: opt('--targets', 'legion,balore,death,graham'),
    fightFrames: Number(opt('--fight-frames', 1800)),
    old: opt('--old', null),
    runner: process.env.AOS_RUNNER || DEFAULT_RUNNER,
    longFights: (await import(pathToFileURL(path.join(TOOLS_EMU, 'tier.mjs')).href)).EMU_QUICK.longFights,
  };
  fs.rmSync(o.cacheDir, { recursive: true, force: true });
  const results = {};
  try {
    for (const c of opt('--cases', 'fight,tiers').split(',')) {
      results[c] = CASES[c](o);
      results[c].pass = Object.values(results[c].checks).every(Boolean);
      console.log(JSON.stringify({ case: c, ...results[c] }));
    }
  } finally {
    fs.rmSync(o.cacheDir, { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'out'), { recursive: true, force: true });
  }
  const pass = Object.values(results).every((r) => r.pass);
  console.log(JSON.stringify({ pass, cases: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.pass ? 'PASS' : 'FAIL'])) }));
  return pass ? 0 : 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
