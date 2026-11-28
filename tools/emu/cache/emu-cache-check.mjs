#!/usr/bin/env node
// tools/emu/cache/emu-cache-check.mjs - the one-time equivalence proofs of the emulator caches (docs/speedup/PLAN.md
// ranks 14 and 15, guardrails G7 and G8; docs/EMULATOR-TESTS.md section 13.5). Re-run it whenever the runner, mGBA,
// Node or this cache changes. Every step is its own Node process (so a stored boot or verdict really crosses
// processes), on a private cache folder under --dir (deleted at the end); the scenarios are the real smoke scripts.
//
//   boot         rank 15: a gym fight (diamond-all-smoke, Manticore, 600 frames) with every cache off (the reference),
//                then with the state cache: cold (a real boot, stored), warm (the stored boot loaded in a new process),
//                verify (a real boot compared with the stored one). Normalized report, every PNG and every value read
//                after the boot (run.mjs read log) must equal the reference's.
//   checkpoints  the repro checkpoints are side commands that change nothing: the same fight with a checkpoint every
//                60 frames and with none must give the reference's report, PNGs and reads.
//   verdict      rank 14: chaosDvd-smoke twice live (AOS_EMU_CACHE=gate opens the gate), then served from the cache
//                in a new process (the live scenario must not run; the report equals the live one), verify mode (live,
//                compared), AOS_REFERENCE=1 (nothing reused or stored), and canary G8-4: the same ROM with one byte
//                changed in its unused end padding must miss and run live.
//   bundle       a failing scenario (the all-mods smoke on the clean ROM: no gym) leaves a repro bundle with the ROM,
//                checkpoints and replay files; loading its last checkpoint and replaying the recorded commands must
//                end on the frame the original runner ended on.
//
//   node tools/emu/cache/emu-cache-check.mjs --dir <scratch dir outside the project> [--build-roms] [--cases boot,checkpoints,verdict,bundle]
//   (ROMs: all-vanilla.gba from diamond-all-roms.mjs --build vanilla, chaos-vanilla.gba from chaosDvd-roms.mjs --variant vanilla)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(HERE, '..', 'scripts');
const sha1 = (b) => createHash('sha1').update(b).digest('hex');

const SCENARIOS = {
  gym: { rom: 'all-vanilla.gba', mod: 'diamond-all-smoke.mjs', fn: 'runAllSmoke', args: (rom, out) => ({ rom, out, targets: 'manticore', 'fight-frames': 600 }) },
  dvd: { rom: 'chaos-vanilla.gba', mod: 'chaosDvd-smoke.mjs', fn: 'runDvdSmoke', args: (rom, out) => ({ rom, out, frames: 480 }) },
  failing: { rom: 'clean-copy.gba', mod: 'diamond-all-smoke.mjs', fn: 'runAllSmoke', args: (rom, out) => ({ rom, out, targets: 'manticore', 'fight-frames': 150 }) },
};

// ------------------------------------------------------------------------------------------------ child

async function child(spec) {
  const { scenario, romDir, out } = spec;
  const s = SCENARIOS[scenario];
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const run = await import(pathToFileURL(path.join(SCRIPTS, '..', 'run.mjs')).href);
  const flow = await import(pathToFileURL(path.join(SCRIPTS, 'aos-flow.mjs')).href);
  const common = await import(pathToFileURL(path.join(HERE, 'common.mjs')).href);
  const vc = await import(pathToFileURL(path.join(HERE, 'verdict-cache.mjs')).href);
  const mod = await import(pathToFileURL(path.join(SCRIPTS, s.mod)).href);
  const t0 = Date.now();
  let report;
  let error = null;
  try {
    report = await mod[s.fn](s.args(path.join(romDir, s.rom), out));
  } catch (e) {
    error = e.message;
  }
  const ms = Date.now() - t0;
  const logs = run.AosEmu.logged.map((e) => e.readLog.slice(e.readLog.indexOf('boot-end') + 1));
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
  return {
    ms, error, pass: !!report?.pass, cmp: cmp && sha1(cmp), cmpText: cmp, reused: !!report?.[Symbol.for('aos.emuCache.verdict')]?.reused, reads: logs.flat().length,
    readsSha: sha1(logs.map((l) => l.join('\n')).join('\n#\n')), pngs, boot: { ...flow.bootReuseStats }, cache: structuredClone(common.stats),
  };
}

// ------------------------------------------------------------------------------------------------ parent

// (one output folder name for every step: where the output folder lies relative to the ROM is part of a verdict's key)
function step(dir, cacheDir, scenario, env, label, romDir = dir) {
  const out = path.join(romDir, 'out', 'run');
  const spec = { scenario, romDir, out };
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child', JSON.stringify(spec)], {
    env: { ...process.env, AOS_CACHE_DIR: cacheDir, AOS_EMU_READLOG: '1', AOS_EMU_CACHE_VERIFY_RATE: '0', AOS_EMU_CACHE_QUIET: '1', ...env },
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true,
  });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('{"child":'));
  if (!line) throw new Error(`${label}: child failed (${r.status}): ${(r.stderr || '').slice(-2000)}`);
  const res = JSON.parse(line).child;
  res.label = label;
  res.stderr = (r.stderr || '').split('\n').filter((l) => /\[emu-cache\]|\[aos-flow\]/.test(l)).slice(-6);
  console.log(JSON.stringify({ step: label, ms: res.ms, pass: res.pass, error: res.error, reused: res.reused, reads: res.reads, pngs: Object.keys(res.pngs).length, boot: res.boot, verdicts: pick(res.cache.verdicts), states: pick(res.cache.states), repro: res.cache.repro }));
  return res;
}

const pick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
const same = (a, b) => ({ report: a.cmp === b.cmp, pngs: JSON.stringify(a.pngs) === JSON.stringify(b.pngs), reads: a.readsSha === b.readsSha && a.reads === b.reads });
const allSame = (a, b) => Object.values(same(a, b)).every(Boolean);

const CASES = {
  boot(dir, cacheDir) {
    const off = { AOS_EMU_STATE_CACHE: 'off', AOS_EMU_VERDICT_CACHE: 'off' };
    const ref = step(dir, cacheDir, 'gym', off, 'boot-reference');
    const cold = step(dir, cacheDir, 'gym', { AOS_EMU_VERDICT_CACHE: 'off', AOS_EMU_STATE_CACHE: 'use' }, 'boot-cold');
    const warm = step(dir, cacheDir, 'gym', { AOS_EMU_VERDICT_CACHE: 'off', AOS_EMU_STATE_CACHE: 'use' }, 'boot-warm');
    const verify = step(dir, cacheDir, 'gym', { AOS_EMU_VERDICT_CACHE: 'off', AOS_EMU_STATE_CACHE: 'verify' }, 'boot-verify');
    const checks = {
      referencePasses: ref.pass,
      coldStored: cold.cache.states.stored >= 1 && cold.boot.persistent === 0,
      warmLoadedFromDisk: warm.boot.persistent >= 1 && warm.cache.states.hit >= 1,
      verifyComparedLive: verify.cache.states.verified >= 1 && verify.cache.states.mismatch === 0,
      coldEqualsReference: allSame(cold, ref),
      warmEqualsReference: allSame(warm, ref),
      verifyEqualsReference: allSame(verify, ref),
    };
    return { checks, detail: { cold: same(cold, ref), warm: same(warm, ref), verify: same(verify, ref) }, seconds: [ref, cold, warm, verify].map((x) => Math.round(x.ms / 100) / 10) };
  },
  checkpoints(dir, cacheDir) {
    const base = { AOS_EMU_STATE_CACHE: 'off' };
    const ref = step(dir, cacheDir, 'gym', { ...base, AOS_EMU_VERDICT_CACHE: 'off' }, 'ck-reference');
    const many = step(dir, cacheDir, 'gym', { ...base, AOS_EMU_VERDICT_CACHE: 'refresh', AOS_EMU_REPRO_INTERVAL: '60' }, 'ck-every-60');
    const none = step(dir, cacheDir, 'gym', { ...base, AOS_EMU_VERDICT_CACHE: 'refresh', AOS_EMU_REPRO: '0' }, 'ck-none');
    return {
      checks: { referencePasses: ref.pass, every60EqualsReference: allSame(many, ref), noneEqualsReference: allSame(none, ref) },
      detail: { every60: same(many, ref), none: same(none, ref) },
      seconds: [ref, many, none].map((x) => Math.round(x.ms / 100) / 10),
    };
  },
  verdict(dir, cacheDir) {
    const base = { AOS_EMU_STATE_CACHE: 'off' };
    const gate = step(dir, cacheDir, 'dvd', { ...base, AOS_EMU_CACHE: 'gate' }, 'verdict-gate');
    const hit = step(dir, cacheDir, 'dvd', { ...base, AOS_EMU_CACHE: 'use' }, 'verdict-hit');
    const verify = step(dir, cacheDir, 'dvd', { ...base, AOS_EMU_CACHE: 'verify' }, 'verdict-verify');
    const ref = step(dir, cacheDir, 'dvd', { ...base, AOS_REFERENCE: '1' }, 'verdict-reference');
    // canary G8-4: one byte changed (the ROM's unused end padding) -> a new ROM sha -> a miss, live
    const rom = fs.readFileSync(path.join(dir, SCENARIOS.dvd.rom));
    // the same bytes in another folder: a hit (re-mapped); then one byte changed in that copy: a miss
    const copyDir = path.join(dir, 'canary');
    fs.mkdirSync(copyDir, { recursive: true });
    fs.copyFileSync(path.join(dir, SCENARIOS.dvd.rom), path.join(copyDir, SCENARIOS.dvd.rom));
    const control = step(dir, cacheDir, 'dvd', { ...base, AOS_EMU_CACHE: 'use' }, 'verdict-control-elsewhere', copyDir);
    let i = rom.length - 1;
    while (i > 0 && rom[i] !== 0xff && rom[i] !== 0x00) i--;
    rom[i] ^= 0x01;
    fs.writeFileSync(path.join(copyDir, SCENARIOS.dvd.rom), rom);
    const canary = step(dir, cacheDir, 'dvd', { ...base, AOS_EMU_CACHE: 'use' }, 'verdict-canary-one-byte', copyDir);
    return {
      checks: {
        gateRanTwiceAndStored: gate.cache.verdicts.live === 2 && gate.cache.verdicts.stored === 1 && gate.pass,
        hitServedWithoutRunning: hit.reused && hit.cache.verdicts.hit === 1 && hit.cache.verdicts.live === 0 && hit.reads === 0,
        // (the reference run renders every frame, so its report's render statistics differ: compared by verdict only)
        hitEqualsLive: hit.cmp === gate.cmp && ref.pass === gate.pass,
        verifyRanLiveAndMatched: verify.cache.verdicts.live === 1 && verify.cache.verdicts.verified === 1 && verify.cmp === gate.cmp,
        referenceUsesNoCache: ref.cache.verdicts.hit === 0 && ref.cache.verdicts.stored === 0 && ref.cache.verdicts.live === 0 && !ref.reused,
        sameBytesElsewhereHit: control.reused && control.cmp === gate.cmp,
        canaryMissedAndRanLive: !canary.reused && canary.cache.verdicts.live >= 1 && canary.cache.verdicts.hit === 0,
      },
      byte: i,
      seconds: { gateTwoRuns: gate.ms / 1000, hit: hit.ms / 1000, verify: verify.ms / 1000, reference: ref.ms / 1000, control: control.ms / 1000, canary: canary.ms / 1000 },
    };
  },
  bundle(dir, cacheDir) {
    fs.copyFileSync(process.env.AOS_ROM, path.join(dir, SCENARIOS.failing.rom));
    const f = step(dir, cacheDir, 'failing', { AOS_EMU_STATE_CACHE: 'off', AOS_EMU_VERDICT_CACHE: 'use', AOS_EMU_REPRO_INTERVAL: '300' }, 'bundle-failing');
    const root = path.join(cacheDir, 'emu-repro');
    const names = fs.existsSync(root) ? fs.readdirSync(root).sort() : [];
    const b = names.length ? path.join(root, names.at(-1)) : null;
    const meta = b ? JSON.parse(fs.readFileSync(path.join(b, 'bundle.json'), 'utf8')) : null;
    const r0 = meta?.runners?.[0];
    const last = r0?.checkpoints?.at(-1);
    let replay = null;
    if (last) {
      const r = spawnSync(process.execPath, [path.join(HERE, 'repro.mjs'), b, '--load', last.id, '--replay', '--out', path.join(dir, 'out', 'replay')], { env: { ...process.env, AOS_CACHE_DIR: cacheDir }, encoding: 'utf8', windowsHide: true });
      const lines = (r.stdout || '').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
      replay = { status: r.status, final: lines.at(-1), replayed: lines.find((l) => 'replayed' in l) };
    }
    return {
      checks: {
        scenarioFailed: !f.pass,
        notStored: f.cache.verdicts.stored === 0,
        bundleWritten: !!meta && f.cache.repro.bundles === 1,
        romInBundle: !!r0?.romCopy && fs.existsSync(path.join(b, r0.romCopy)),
        checkpointsInBundle: (r0?.checkpoints?.length ?? 0) >= 1 && fs.existsSync(path.join(b, last.state)),
        replayEndsOnTheOriginalFrame: !!replay && replay.status === 0 && replay.final?.frames === r0.frames,
      },
      bundle: b, runner: r0 && { frames: r0.frames, checkpoints: r0.checkpoints.map((c) => `${c.id}@${c.frame} (+${c.commandsAfter} commands)`) }, replay,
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
    console.error('usage: emu-cache-check.mjs --dir <scratch dir> [--build-roms] [--cases boot,checkpoints,verdict,bundle]');
    return 1;
  }
  const { safeOutDir } = await import(pathToFileURL(path.join(SCRIPTS, 'juliusTwin-lib.mjs')).href);
  const dir = safeOutDir(opt('--dir'));
  if (argv.includes('--build-roms')) {
    for (const [script, args] of [['diamond-all-roms.mjs', ['--build', 'vanilla']], ['chaosDvd-roms.mjs', ['--variant', 'vanilla']]]) {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), '--out', dir, ...args], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
      if (r.status !== 0) throw new Error(`${script} failed`);
    }
  }
  const cacheDir = path.join(dir, 'cache');
  fs.rmSync(cacheDir, { recursive: true, force: true });
  const results = {};
  try {
    for (const c of opt('--cases', Object.keys(CASES).join(',')).split(',')) {
      results[c] = CASES[c](dir, cacheDir);
      results[c].pass = Object.values(results[c].checks).every(Boolean);
      console.log(JSON.stringify({ case: c, ...results[c] }));
    }
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'out'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'canary'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, SCENARIOS.failing.rom), { force: true });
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
