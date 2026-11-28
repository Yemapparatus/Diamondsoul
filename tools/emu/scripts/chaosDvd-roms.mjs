#!/usr/bin/env node
// tools/emu/scripts/chaosDvd-roms.mjs - builds the DiamondSoul TEST BUILD ROMs for the Chaos smoke tests of
// "Spiral DVD Chaos" (chaosDvd) and "Desperation snake" (chaosDesperation): the DEBUG boss gym (route: mailbox gym ->
// Chaos core) plus both mods, on the Fuse / QoL baselines the mods must work with, through the project's own
// TypeScript code (Vite's SSR loader, like gym-roms.mjs).
//
//   node tools/emu/scripts/chaosDvd-roms.mjs --out <dir> [--rom <clean ROM>] [--variant <name> ...]
//
// Variants (default: all):
//   vanilla        the clean ROM + DiamondSoul (chaos=Vanilla: the 12-spike attack), both mods at their defaults
//   cs2026         Fuse CopperSoul2026 (chaos=Spiral) + QoL CopperSoul, Fuse first, seed 424242, both mods
//   cs2026-qf      the same, QoL first, seed 777, Fuse eyes=RespawnFastWeak
//   double         CopperSoul2026 + QoL with chaos=Double and eyes=RespawnClassic, both mods at their defaults
//   double-static  the same with the test options: DVD mirrorDouble, desperation doubleChaos=staticBuffer
//   options        the clean ROM with the other parameters: DVD 1.00 px/frame, spikes only, box inside the eyes,
//                  flash; desperation threshold 1000, 2 extra snakes, no cue, staticBuffer
// Each variant writes <dir>/chaos-<variant>.gba and a .json sidecar (settings, spoiler lines, written ranges, the gym
// targets, so tools/emu/scripts/gym-matrix.mjs can use the ROM too). ROMs are derived from the user's ROM: keep <dir> outside the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from './gym-roms.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));

export const CHAOS_VARIANTS = {
  vanilla: { base: 'clean', seed: 424242, mods: { chaosDvd: {}, chaosDesperation: {} } },
  cs2026: { preset: 'CopperSoul2026', seed: 424242, order: 'fuse-then-qol', mods: { chaosDvd: {}, chaosDesperation: {} } },
  'cs2026-qf': { preset: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse', fuse: { eyes: 'RespawnFastWeak' }, mods: { chaosDvd: {}, chaosDesperation: {} } },
  double: { preset: 'CopperSoul2026', seed: 424242, order: 'fuse-then-qol', fuse: { chaos: 'Double', eyes: 'RespawnClassic' }, mods: { chaosDvd: {}, chaosDesperation: {} } },
  'double-static': {
    preset: 'CopperSoul2026', seed: 424242, order: 'fuse-then-qol', fuse: { chaos: 'Double', eyes: 'RespawnClassic' },
    mods: { chaosDvd: { mirrorDouble: true }, chaosDesperation: { doubleChaos: 'staticBuffer' } },
  },
  options: {
    base: 'clean', seed: 99,
    mods: { chaosDvd: { speed: 100, when: 'spikesOnly', bounds: 'eyes', flash: true }, chaosDesperation: { threshold: 1000, extraSnakes: 2, cue: false, doubleChaos: 'staticBuffer' } },
  },
};

function parseArgs(argv) {
  const out = { variant: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) out[k] = true;
    else {
      if (k === 'variant') out.variant.push(v);
      else out[k] = v;
      i++;
    }
  }
  return out;
}

function refuseInsideProject(outDir) {
  const within = (root, dir) => {
    const r = path.relative(root, dir);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  const roots = [REPO, path.resolve(HERE, '..', '..', '..')];
  if (roots.some((root) => within(root, outDir))) throw new Error(`refusing to write ROMs inside the project (${outDir}); use the scratchpad`);
  fs.mkdirSync(outDir, { recursive: true });
  if (roots.some((root) => within(root, fs.realpathSync.native(outDir)))) throw new Error(`refusing to write ROMs inside the project (${outDir})`);
}

export async function buildChaosRoms(args) {
  const romPath = args.rom || process.env.AOS_ROM;
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const outDir = path.resolve(args.out || '.');
  refuseInsideProject(outDir);
  const names = args.variant?.length ? args.variant : Object.keys(CHAOS_VARIANTS);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    let fuseEngine = null;
    let qolEngine = null;
    for (const name of names) {
      const v = CHAOS_VARIANTS[name];
      if (!v) throw new Error(`unknown variant ${name}; one of ${Object.keys(CHAOS_VARIANTS).join(', ')}`);
      let d = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
      for (const [mod, params] of Object.entries(v.mods)) {
        d = core.setDiamondModEnabled(d, mod, true);
        for (const [k, val] of Object.entries(params)) d = core.setDiamondParam(d, mod, k, val);
      }
      let out;
      let spoiler;
      let writes = null;
      let fuseOptions = null;
      if (v.base === 'clean') {
        const r = diamond.applyDiamond(rom, d, { seed: v.seed, cleanRom: rom, test: true });
        out = r.rom;
        spoiler = r.spoiler;
        writes = r.writes.map((w) => ({ start: '0x' + w.start.toString(16), end: '0x' + w.endExclusive.toString(16), owner: w.owner }));
      } else {
        fuseEngine ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qolEngine ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(v.preset);
        s.fuse.seed = v.seed;
        s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
        Object.assign(s.fuse.options, v.fuse ?? {});
        if (v.order) s.order = v.order;
        s.diamond = d;
        fuseOptions = { chaos: s.fuse.options.chaos, eyes: s.fuse.options.eyes, order: s.order, qol: s.qol ? 'CopperSoul' : null };
        const r = await core.generateCombined(rom, s, { fuse: fuseEngine, qol: qolEngine }, { identity, diamondTest: true });
        out = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Chaos|TEST BUILD|markers|Not in effect/.test(l));
      }
      const file = path.join(outDir, `chaos-${name}.gba`);
      fs.writeFileSync(file, out);
      // gym targets of the final ROM (the clean ROM's for the clean-ROM variants): gym-matrix.mjs reads them as --meta
      const targets = gym.findGymTargets(v.base === 'clean' ? rom : out);
      const meta = { variant: name, seed: v.seed, file, crc32: core.crc32Hex(core.crc32(out)), fuse: fuseOptions, mods: v.mods, spoiler, writes, targets };
      fs.writeFileSync(path.join(outDir, `chaos-${name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildChaosRoms(parseArgs(process.argv.slice(2))).then(
    (r) => console.log(JSON.stringify(r.map((m) => ({ variant: m.variant, file: m.file, crc32: m.crc32, fuse: m.fuse, spoiler: m.spoiler.filter((l) => /Chaos|Not in effect/.test(l)) })), null, 1)),
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
