#!/usr/bin/env node
// tools/emu/scripts/diamond-all-roms.mjs - builds DiamondSoul TEST BUILD ROMs with EVERY mod on at once (the
// combination of diamond-all-lib.mjs: every list item, Double Headhunter, Double Balore (stacked, the copy's fists on
// their own seed), Death phase 2 double and +25 % speed, an arena effect for every boss, swarms, the boss gym with god
// mode, the Double Chaos snake block and wild speed rolls; on the `ruleset` baseline Kaizo Graham with his final form
// at +25 % instead of Graham always faster), through the project's own TypeScript code (Vite's SSR loader), for
// diamond-all-smoke.mjs.
//
//   node tools/emu/scripts/diamond-all-roms.mjs --out <dir> [--rom <clean ROM>] [--build vanilla|<baseline id> ...]
//
// Builds (default: all): vanilla (the clean ROM + DiamondSoul only) and every baseline of ALL_BASELINES
// (cs2026, cs2026-qf, ironsoul, area, expert, cs2026-pal, ruleset). Each writes <dir>/all-<build>.gba and a .json sidecar with
// the gym targets (computed from that ROM), the DiamondSoul spoiler lines, the installed hooks, the write list and
// `kaizo` (Kaizo Graham instead of Graham always faster; fusecv's file is read from vendor/diamond/kaizoGraham).
// ROMs are derived from the user's ROM: <dir> must be outside the project (the scratchpad). --rom defaults to $AOS_ROM.
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_BASELINES, KAIZO_TAR, baselineDiamond, baselineSettings, installedHooks } from './diamond-all-lib.mjs';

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

function safeOut(dir) {
  const outDir = path.resolve(dir);
  const within = (root, d) => {
    const r = path.relative(root, d);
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
  return outDir;
}

export async function buildAllRoms(args) {
  const romPath = args.rom || process.env.AOS_ROM;
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const outDir = safeOut(args.out || '.');
  const clean = new Uint8Array(fs.readFileSync(romPath));
  const server = await createServer({
    root: REPO,
    configFile: path.join(REPO, 'vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (p) => server.ssrLoadModule(p);
  const results = [];
  try {
    const core = await load('/src/core/index.ts');
    const diamond = await load('/src/engines/diamond/index.ts');
    const gym = await load('/src/engines/diamond/mods/gym.ts');
    const identity = core.identifyRom(clean);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    const wanted = args.build.length ? args.build : ['vanilla', ...ALL_BASELINES.map((b) => b.id)];
    if (wanted.some((id) => ALL_BASELINES.find((x) => x.id === id)?.kaizo)) {
      // Kaizo Graham links fusecv's file from the relink adapter's store (the page's bundled file)
      const adapter = await load('/src/engines/diamond/relinkAdapter/index.ts');
      const tar = path.join(REPO, KAIZO_TAR);
      const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
      if (!added.ok) throw new Error(added.error);
    }
    let fuse = null;
    let qol = null;
    let palette = null;
    for (const build of wanted) {
      let out;
      let spoiler;
      let res;
      let seed = 424242;
      const b = build === 'vanilla' ? null : ALL_BASELINES.find((x) => x.id === build);
      const ds = baselineDiamond(core, b, { test: true });
      if (build === 'vanilla') {
        res = diamond.applyDiamond(clean, ds, { seed, cleanRom: clean, test: true });
        out = res.rom;
        spoiler = res.spoiler;
      } else {
        if (!b) throw new Error(`unknown build ${build}; one of vanilla, ${ALL_BASELINES.map((x) => x.id).join(', ')}`);
        seed = b.seed;
        fuse ??= await (await load('/src/engines/fuse/index.ts')).createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qol ??= (await load('/src/engines/qol/index.ts')).createQolEngine();
        palette ??= (await load('/src/engines/palette/index.ts')).createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(REPO, 'vendor', file))) });
        const layer = { apply: (rom, s, ctx) => (res = diamond.diamondLayer.apply(rom, s, ctx)) };
        const r = await core.generateCombined(clean, baselineSettings(core, b, ds), { fuse, qol, palette, diamond: layer }, { identity, diamondTest: true });
        out = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|^ {2}\S|TEST BUILD|markers|^Preset: /.test(l) && !l.startsWith('  - '));
      }
      const name = `all-${build}`;
      const file = path.join(outDir, `${name}.gba`);
      fs.writeFileSync(file, out);
      const meta = {
        build,
        seed,
        preset: b?.preset ?? null,
        kaizo: !!b?.kaizo,
        file,
        crc32: core.crc32Hex(core.crc32(out)),
        hooks: installedHooks(out),
        targets: gym.findGymTargets(build === 'vanilla' ? clean : out),
        spoiler,
        writes: res.writes.map((w) => `${w.owner} 0x${w.start.toString(16)}-0x${(w.endExclusive - 1).toString(16)}`),
        warnings: res.warnings,
        diamond: ds,
      };
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await server.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildAllRoms(parseArgs(process.argv.slice(2))).then(
    (r) => {
      for (const m of r) console.log(JSON.stringify({ build: m.build, kaizo: m.kaizo, file: m.file, crc32: m.crc32, hooks: '0x' + m.hooks.toString(16), targets: m.targets.map((t) => `${t.id} ${t.room} ${t.method}`).join('; '), warnings: m.warnings }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
