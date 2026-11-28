#!/usr/bin/env node
// tools/emu/scripts/ruleset-roms.mjs - builds the ROMs of the DiamondSoul ruleset (the combined preset "DiamondSoul":
// Fuse IronSoul + weaponstat=RandomExcludeStarter, QoL IronSoul, the QoL patch first (the preset's order since the
// second play-test of 2026-10-20; Fuse first before), the Symphony of the Colors palette (since 2026-10-22), the
// DiamondSoul ruleset; docs/DIAMONDSOUL.md "DiamondSoul rules") for ruleset-smoke.mjs, through the project's own
// TypeScript code (Vite's SSR loader, like gym-roms.mjs), with fusecv's bundled Kaizo Graham file
// (vendor/diamond/kaizoGraham) and the bundled palette patch (vendor/palettes; without it the palette is Vanilla, and
// the script says so).
//
//   node tools/emu/scripts/ruleset-roms.mjs --out <dir> [--rom <clean ROM>] [--seed 31337 --seed 424242 ...] [--no-kaizo]
//
// Per seed (default 31337, 424242, 2026):
//   rs-<seed>.gba        the production ROM exactly as the page makes it (preset picked, no test values, no gym)
//   rs-<seed>-gym.gba    the same settings plus the DEBUG boss gym (god mode): a -DSTEST test build the emulator
//                        scripts can drive (every other byte of the DiamondSoul block as in the production ROM but
//                        the gym's module, hook and header flags)
//   kg-<seed>/kg-final.gba, kg-<seed>/kg-nospeed.gba   the gym build, and the gym build with Kaizo Graham's final-form
//                        speed off (test value), for kaizoGraham-smoke.mjs's "final" comparison (--no-kaizo skips them)
// Each ROM gets a .json sidecar that the existing smoke scripts read: gym targets, spoiler lines, written ranges, the
// installed hooks, the decoded swarm option block (swarms-smoke.mjs), the rolled arena effect and swarm per boss, the
// Julius twin's parameters (juliusTwin-smoke.mjs) and the weapon expectations (weaponPerKill-smoke.mjs).
// ROMs are derived from the user's ROM: <dir> must be outside the project (the scratchpad). --rom defaults to $AOS_ROM.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { installedHooks } from './diamond-all-lib.mjs';
import { decodeSwOpts } from './swarms-lib.mjs';
import { expectations } from './weaponPerKill-roms.mjs';
import { safeOutDir } from './roomEffects-lib.mjs';
import { EMU_FULL, emuTierSettings } from '../tier.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

/** The ruleset seeds (the full tier's: tools/emu/tier.mjs). The quick tier (AOS_EMU_TIER=quick) builds and runs the first one only. */
export const RULESET_SEEDS = [...EMU_FULL.rulesetSeeds];
/** The default seeds of this process's emulator tier. */
export const tierRulesetSeeds = () => [...emuTierSettings().rulesetSeeds];
/** The four bosses that always have a random swarm and a random windy-or-bouncy arena in the ruleset (their challenges). */
export const SWARM_ARENA_BOSSES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];
const BOSS_NAMES = { creakingSkull: 'Creaking Skull', manticore: 'Manticore', greatArmor: 'Great Armor', bigGolem: 'Big Golem' };
/** The bundled palette files the ruleset's palette (Symphony of the Colors (Masked Dedede’s version)) comes from. */
const PALETTE_FILES = ['vendor/palettes/symphony-of-the-colors-alt.ips', 'vendor/palettes/symphony-of-the-colors-alt.sheets.json'];

async function loadProject() {
  const server = await createServer({
    root: REPO,
    configFile: path.join(REPO, 'vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (m) => server.ssrLoadModule(m);
  return {
    core: await load('/src/core/index.ts'),
    diamond: await load('/src/engines/diamond/index.ts'),
    gym: await load('/src/engines/diamond/mods/gym.ts'),
    wk: await load('/src/engines/diamond/mods/weaponPerKill.ts'),
    fuse: await load('/src/engines/fuse/index.ts'),
    qol: await load('/src/engines/qol/index.ts'),
    palette: await load('/src/engines/palette/index.ts'),
    adapter: await load('/src/engines/diamond/relinkAdapter/index.ts'),
    close: () => server.close(),
  };
}

/** The rolled arena effect and swarm kind per boss, from the DiamondSoul spoiler lines. */
export function rolledFromSpoiler(lines) {
  const room = lines.find((l) => /^\s*Room effects: /.test(l)) ?? '';
  const swarms = lines.find((l) => /^\s*Swarms: /.test(l)) ?? '';
  const out = {};
  for (const [id, name] of Object.entries(BOSS_NAMES)) {
    const e = new RegExp(`${name} (windy|bouncy)`).exec(room);
    const k = new RegExp(`${name} (Ghosts|Winged Skeletons|Medusa Heads \\((?:blue|yellow)\\)|Zombies)`).exec(swarms);
    out[id] = { effect: e ? e[1] : null, swarm: k ? k[1] : null };
  }
  return out;
}

export async function buildRulesetRoms({ rom: romPath = process.env.AOS_ROM, out, seeds = RULESET_SEEDS, kaizo = true }) {
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const dir = safeOutDir(out);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const metas = [];
  try {
    const { core, diamond, gym, wk, adapter } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    if (!added.ok) throw new Error(added.error);
    const fuse = await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = p.qol.createQolEngine();
    const havePalette = PALETTE_FILES.every((f) => fs.existsSync(path.join(REPO, f)));
    const palette = havePalette ? p.palette.createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(REPO, 'vendor', file))) }) : null;
    if (!palette) console.error(`ruleset-roms: ${PALETTE_FILES.join(' or ')} is missing, so these ROMs use the Vanilla palette (the preset sets Symphony of the Colors (Masked Dedede’s version))`);
    const swOptsAddr = 0x087b0000 + parseInt(diamond.DS_TEMPLATES.swarms.symbols.sw_opts, 16);
    const write = (file, bytes, meta) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
      fs.writeFileSync(file.replace(/\.gba$/i, '.json'), JSON.stringify(meta, null, 1));
      metas.push(meta);
    };
    for (const seed of seeds) {
      // ---- the production ROM: exactly what the page makes with the preset picked
      const s = core.applyCombinedPreset('DiamondSoul');
      s.fuse.seed = seed;
      if (!palette) s.palette = 'vanilla';
      const engines = { fuse, qol, ...(palette ? { palette } : {}) };
      const prod = await core.generateCombined(rom, s, engines, { identity, presetId: 'DiamondSoul' });
      const pl = prod.spoiler.split('\n');
      const headerEnd = pl.findIndex((l) => l.startsWith('Credits:'));
      write(path.join(dir, `rs-${seed}.gba`), prod.rom, {
        name: `rs-${seed}`,
        kind: 'production',
        seed,
        palette: s.palette ?? 'vanilla',
        crc32: core.crc32Hex(core.crc32(prod.rom)),
        filename: prod.filename,
        matched: core.matchCombinedPreset(s, 'DiamondSoul')?.id ?? null,
        link: core.encodeShareQuery(s),
        header: pl.slice(0, headerEnd).filter((l) => !/^(Share link|Fuse share link): /.test(l)),
        warnings: prod.warnings,
        hooks: installedHooks(prod.rom),
      });
      // ---- the same with the DEBUG boss gym (god mode): the test build the scripts drive
      const testBuild = async (diamondSettings) => {
        let res = null;
        const layer = { apply: (r, st, ctx) => (res = diamond.diamondLayer.apply(r, st, ctx)) };
        const r = await core.generateCombined(rom, { ...s, diamond: diamondSettings }, { ...engines, diamond: layer }, { identity, presetId: 'DiamondSoul', diamondTest: true });
        return { r, res };
      };
      const gymOn = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
      const { r: tb, res } = await testBuild(gymOn);
      const tl = tb.spoiler.split('\n');
      const dsLines = tl.filter((l) => /DiamondSoul|^ {2}\S|TEST BUILD|markers|^Preset: |^Fuse settings: /.test(l) && !l.startsWith('  - '));
      const n = core.normalizeDiamondSettings(gymOn);
      const meta = {
        name: `rs-${seed}-gym`,
        kind: 'test build (gym)',
        base: 'DiamondSoul',
        variant: 'ruleset',
        seed,
        crc32: core.crc32Hex(core.crc32(tb.rom)),
        filename: tb.filename,
        hooks: installedHooks(tb.rom),
        targets: gym.findGymTargets(tb.rom),
        spoiler: dsLines,
        warnings: tb.warnings,
        writes: res?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null,
        rolled: rolledFromSpoiler(tl),
        swOpts: decodeSwOpts(tb.rom, swOptsAddr),
        // juliusTwin-smoke.mjs: the twin HP the build asked for
        mods: { juliusTwin: n.mods.juliusTwin.params },
        // weaponPerKill-smoke.mjs: the weapon mod's settings and the option block as written
        fuse: { startweap: s.fuse.options.startweap, weaponstat: s.fuse.options.weaponstat, order: s.order, qol: 'IronSoul', gearReset: !!s.qol?.enableBossKillGearReset },
        params: n.mods.weaponPerKill.params,
        expect: expectations(wk, diamond, tb.rom),
      };
      write(path.join(dir, `rs-${seed}-gym.gba`), tb.rom, meta);
      if (kaizo) {
        // kaizoGraham-smoke.mjs "final": the same build, and the same with the final-form speed off (test value)
        const kgDir = path.join(dir, `kg-${seed}`);
        const kgMeta = (name, bytes, spoiler) => ({ name, seed, crc32: core.crc32Hex(core.crc32(bytes)), targets: gym.findGymTargets(bytes), spoiler: spoiler.filter((l) => /Kaizo|Graham|DiamondSoul|TEST BUILD/.test(l)) });
        write(path.join(kgDir, 'kg-final.gba'), tb.rom, kgMeta('kg-final', tb.rom, tl));
        const { r: ns } = await testBuild(core.setDiamondParam(gymOn, 'kaizoGraham', 'finalSpeed', 'off'));
        write(path.join(kgDir, 'kg-nospeed.gba'), ns.rom, kgMeta('kg-nospeed', ns.rom, ns.spoiler.split('\n')));
      }
    }
  } finally {
    await p.close();
  }
  return metas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const args = { seeds: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--rom') args.rom = argv[++i];
    else if (argv[i] === '--seed') args.seeds.push(Number(argv[++i]));
    else if (argv[i] === '--no-kaizo') args.kaizo = false;
  }
  if (!args.out) {
    console.error('usage: ruleset-roms.mjs --out <dir> [--rom <clean ROM>] [--seed N ...] [--no-kaizo]');
    process.exitCode = 1;
  } else {
    buildRulesetRoms({ ...args, seeds: args.seeds.length ? args.seeds : tierRulesetSeeds() }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, crc32: m.crc32, filename: m.filename, hooks: m.hooks !== undefined ? hex(m.hooks, 4) : undefined, rolled: m.rolled, matched: m.matched, warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
