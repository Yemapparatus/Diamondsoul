#!/usr/bin/env node
// tools/emu/scripts/gym-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the emulator runs,
// through the project's own TypeScript code (loaded with Vite's SSR loader, so nothing is duplicated here).
//
//   node tools/emu/scripts/gym-roms.mjs --out <dir> [--rom <clean ROM>] [--build <name> ...] [--seed N]
//        [--auto <target>] [--loadout stage|early|mid|late|weak] [--god] [--mods chaosDvd,deathSickles,...]
//
// Builds (default: vanilla and cs2026):
//   vanilla      the clean ROM + DiamondSoul only (applyDiamond on the clean ROM: the vanilla map)
//   cs2026       Fuse CopperSoul2026 (area randomizer + dead-end boss shuffle) + QoL CopperSoul + DiamondSoul,
//                the real pipeline (generateCombined, diamondTest: true)
//   <preset id>  any combined preset id of src/core/presets.ts (e.g. "fuse:Area")
// Each build writes <dir>/gym-<build>[-<seed>].gba and a .json sidecar with the gym targets, the spoiler's
// DiamondSoul lines and the written ranges. ROMs are derived from the user's ROM: keep <dir> outside the project
// (the scratchpad). --rom defaults to $AOS_ROM.
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));

function parseArgs(argv) {
  const out = { build: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) out[k] = true;
    else {
      if (k === 'build') out.build.push(v);
      else out[k] = v;
      i++;
    }
  }
  return out;
}

/** Loads the project's modules through Vite (aliases such as @vendor resolve like in the app and the tests). */
export async function loadProject() {
  const server = await createServer({
    root: REPO,
    configFile: path.join(REPO, 'vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (p) => server.ssrLoadModule(p);
  return {
    core: await load('/src/core/index.ts'),
    diamond: await load('/src/engines/diamond/index.ts'),
    gym: await load('/src/engines/diamond/mods/gym.ts'),
    fuse: await load('/src/engines/fuse/index.ts'),
    qol: await load('/src/engines/qol/index.ts'),
    /** Any other project module through the same loader (e.g. the relink adapter). */
    load,
    close: () => server.close(),
  };
}

/** DiamondSoul settings: the gym (with its parameters) plus any other mods named. */
function diamondSettings(core, args) {
  let d = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
  if (args.auto) d = core.setDiamondParam(d, 'gym', 'autoTarget', String(args.auto));
  if (args.loadout) d = core.setDiamondParam(d, 'gym', 'loadout', String(args.loadout));
  if (args.god) d = core.setDiamondParam(d, 'gym', 'god', true);
  for (const m of String(args.mods || '').split(',').filter(Boolean)) d = core.setDiamondModEnabled(d, m, true);
  return d;
}

export async function buildGymRoms(args) {
  const romPath = args.rom || process.env.AOS_ROM;
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const outDir = path.resolve(args.out || '.');
  // ROM-derived files never go into the project (either spelling of its path: see vite.config.ts)
  const within = (root, dir) => {
    const r = path.relative(root, dir);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  const roots = [REPO, path.resolve(HERE, '..', '..', '..')];
  const refuse = () => new Error(`refusing to write ROMs inside the project (${outDir}); use the scratchpad`);
  if (roots.some((root) => within(root, outDir))) throw refuse();
  const created = !fs.existsSync(outDir);
  fs.mkdirSync(outDir, { recursive: true });
  if (roots.some((root) => within(root, fs.realpathSync.native(outDir)))) {
    if (created) fs.rmdirSync(outDir);
    throw refuse();
  }
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    const ds = diamondSettings(core, args);
    const seed = args.seed !== undefined ? Number(args.seed) : 424242;
    let fuseEngine = null;
    let qolEngine = null;
    for (const build of args.build.length ? args.build : ['vanilla', 'cs2026']) {
      let out;
      let spoiler;
      let writes;
      let targetsRom;
      const name = build === 'vanilla' ? 'gym-vanilla' : `gym-${build.replace(/[^\w-]+/g, '_')}-${seed}`;
      if (build === 'vanilla') {
        const r = diamond.applyDiamond(rom, ds, { seed, cleanRom: rom, test: true });
        out = r.rom;
        spoiler = r.spoiler;
        writes = r.writes;
        targetsRom = rom;
      } else {
        fuseEngine ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qolEngine ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(build === 'cs2026' ? 'CopperSoul2026' : build);
        s.fuse.seed = seed;
        s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
        s.diamond = ds;
        const r = await core.generateCombined(rom, s, { fuse: fuseEngine, qol: qolEngine }, { identity, diamondTest: true });
        out = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|gym|Gym|TEST BUILD|markers/.test(l));
        writes = null;
        targetsRom = out;
      }
      const file = path.join(outDir, `${name}.gba`);
      fs.writeFileSync(file, out);
      const targets = gym.findGymTargets(targetsRom);
      const meta = { build, seed, file, crc32: core.crc32Hex(core.crc32(out)), targets, spoiler, writes, diamond: ds };
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildGymRoms(parseArgs(process.argv.slice(2))).then(
    (r) => {
      for (const m of r) console.log(JSON.stringify({ build: m.build, file: m.file, crc32: m.crc32, targets: m.targets.map((t) => `${t.id} ${t.room} (${t.x},${t.y}) ${t.method}`) }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
