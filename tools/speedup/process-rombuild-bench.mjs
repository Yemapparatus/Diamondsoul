#!/usr/bin/env node
// Throwaway benchmark for docs/speedup/process.md. Read-only on the repository and the ROM; writes nothing but
// Vite's cache (redirected to --cache) and an optional JSON report.
// What it measures: the fixed cost every *-roms.mjs pays (Vite SSR server + project modules + engines), the cost of
// one combined "DiamondSoul" ROM, how much of it is the DiamondSoul stage alone (what a Fuse+QoL baseline cache
// would leave), and whether two builds of the same settings are byte-identical (the premise of a ROM cache).
// Usage: AOS_ROM=<clean> node tools/speedup/process-rombuild-bench.mjs --cache <dir> [--seed 31337] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..'));
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const cacheDir = opt('--cache');
const seed = Number(opt('--seed', '31337'));
const jsonOut = opt('--json');
if (!cacheDir) throw new Error('--cache <dir outside the repo> is required');
const romPath = process.env.AOS_ROM;
if (!romPath || !fs.existsSync(romPath)) throw new Error('set AOS_ROM');

const sha = (u8) => crypto.createHash('sha256').update(u8).digest('hex').slice(0, 16);
const T = {};
const lap = async (k, f) => {
  const t = performance.now();
  const r = await f();
  T[k] = Math.round(performance.now() - t);
  return r;
};

const rom = new Uint8Array(fs.readFileSync(romPath));
const mem0 = process.memoryUsage().rss;
const server = await lap('viteServer', () =>
  createServer({
    root: REPO,
    configFile: path.join(REPO, 'vite.config.ts'),
    cacheDir: path.resolve(cacheDir),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  }),
);
try {
  const load = (m) => server.ssrLoadModule(m);
  const p = await lap('loadModules', async () => ({
    core: await load('/src/core/index.ts'),
    diamond: await load('/src/engines/diamond/index.ts'),
    fuse: await load('/src/engines/fuse/index.ts'),
    qol: await load('/src/engines/qol/index.ts'),
    adapter: await load('/src/engines/diamond/relinkAdapter/index.ts'),
  }));
  const { core, diamond, adapter } = p;
  const identity = await lap('identifyRom', () => core.identifyRom(rom));
  const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
  adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
  const fuse = await lap('createFuseEngine', () => p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
  const qol = await lap('createQolEngine', () => p.qol.createQolEngine());

  const s = core.applyCombinedPreset('DiamondSoul');
  s.fuse.seed = seed;
  // --skip-mod <id> (repeatable): leave a mod out, e.g. one another agent is editing right now (shared working tree)
  const skipped = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--skip-mod') skipped.push(argv[i + 1]);
  for (const id of skipped) s.diamond = core.setDiamondModEnabled(s.diamond, id, false);
  T.skippedMods = skipped.join(',') || null;
  // a pass-through DiamondSoul layer that records the stage's input and its own time
  let dsIn = null;
  let dsCtx = null;
  let dsMs = 0;
  const layer = {
    apply: (r, st, ctx) => {
      dsIn = r.slice();
      dsCtx = ctx;
      const t = performance.now();
      const out = diamond.diamondLayer.apply(r, st, ctx);
      dsMs = performance.now() - t;
      return out;
    },
  };
  const prod1 = await lap('generateCombined_prod_1', () => core.generateCombined(rom, s, { fuse, qol, diamond: layer }, { identity, presetId: 'DiamondSoul' }));
  T.dsStage_prod_1 = Math.round(dsMs);
  const base1 = sha(dsIn);
  const prod2 = await lap('generateCombined_prod_2', () => core.generateCombined(rom, s, { fuse, qol, diamond: layer }, { identity, presetId: 'DiamondSoul' }));
  T.dsStage_prod_2 = Math.round(dsMs);
  const base2 = sha(dsIn);
  // the gym test build: only the DiamondSoul settings differ, so the Fuse+QoL stages repeat the same work
  const gymOn = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
  const gym = await lap('generateCombined_gym', () => core.generateCombined(rom, { ...s, diamond: gymOn }, { fuse, qol, diamond: layer }, { identity, presetId: 'DiamondSoul', diamondTest: true }));
  T.dsStage_gym = Math.round(dsMs);
  const base3 = sha(dsIn);
  // the DiamondSoul stage alone on the recorded Fuse+QoL output (what a baseline cache hit costs)
  const dsOnly = await lap('dsStageAlone_gym', () => diamond.diamondLayer.apply(dsIn.slice(), gymOn, dsCtx));
  const dsOnlyBytes = dsOnly.rom ?? dsOnly;
  const report = {
    seed,
    timesMs: T,
    rssMB: { start: Math.round(mem0 / 2 ** 20), end: Math.round(process.memoryUsage().rss / 2 ** 20) },
    sha: {
      prod1: sha(prod1.rom),
      prod2: sha(prod2.rom),
      gym: sha(gym.rom),
      baselineBeforeDs: [base1, base2, base3],
      dsStageAloneGym: sha(dsOnlyBytes),
    },
    deterministic: sha(prod1.rom) === sha(prod2.rom),
    baselineShared: base1 === base2 && base2 === base3,
    note: 'dsStageAloneGym differs from gym.rom only by the pipeline steps after the layer (marker restamp); compare times, not bytes',
  };
  console.log(JSON.stringify(report, null, 1));
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
} finally {
  await server.close();
}
