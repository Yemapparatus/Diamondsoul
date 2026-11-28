#!/usr/bin/env node
// tools/emu/scripts/headhunterForms-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the
// "Headhunter: all forms at once" smoke test, through the project's own TypeScript code (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/headhunterForms-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>[:<config>[:<seed>]] ...
//
//   base    vanilla (clean ROM + DiamondSoul), a combined preset id (CopperSoul2026, fuse:DoorAllBosses, ...) with the
//           gym and this mod alone, or ruleset: the combined preset "DiamondSoul" as the page makes it (its own
//           DiamondSoul ruleset, fusecv's bundled Kaizo Graham, the bundled palette, QoL first) plus the gym (god mode)
//           and this mod (Double Headhunter, the ruleset's, is then off)
//   config  default, or modifiers joined by "+": p<N> (each form's HP %), f2 (turns every second frame: flicker
//           everyOtherFrame), weapon (+ weapon per kill), armor
//           (+ armor per kill), speed (+ the enemy speed roll at its defaults: its UpdateEntities wrapper is in the
//           ROM), qolfirst (patch order qol-then-fuse), noqol (QoL off)
//   e.g. vanilla, vanilla:p50, CopperSoul2026:default:424242, CopperSoul2026:weapon+armor:424242
// Each build writes <dir>/hf-<base>-<config>[-<seed>].gba and a .json sidecar. The output directory must be outside
// the project (the scratchpad).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO, buildRoms, parseArgs, safeOutDir } from './juliusTwin-lib.mjs';
import { loadProject } from './gym-roms.mjs';

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'default', seed] = fields;
  const params = {};
  const mods = { headhunterForms: params };
  const b = { base, seed: seed ? Number(seed) : undefined };
  for (const c of config.split('+')) {
    if (c === 'default') continue;
    if (/^p\d+$/.test(c)) params.hpPercent = Number(c.slice(1));
    else if (c === 'f2') params.flicker = 'everyOtherFrame';
    else if (c === 'weapon') mods.weaponPerKill = {};
    else if (c === 'armor') mods.armorPerKill = {};
    else if (c === 'speed') mods.enemySpeed = {};
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  return { ...b, name: `hf-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods };
}

/**
 * The ruleset builds (base `ruleset`): the combined preset "DiamondSoul" as the page makes it, its DiamondSoul settings
 * plus the gym (god mode) and this mod with the build's parameters, through generateCombined with the bundled Kaizo
 * Graham file and palette (as ruleset-roms.mjs). Writes <dir>/<name>.gba and its .json sidecar.
 */
export async function buildRulesetRoms({ rom: romPath = process.env.AOS_ROM, out, builds }) {
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const dir = safeOutDir(out);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const adapter = await p.load('/src/engines/diamond/relinkAdapter/index.ts');
    const palMod = await p.load('/src/engines/palette/index.ts');
    const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    if (!added.ok) throw new Error(added.error);
    const fuse = await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = p.qol.createQolEngine();
    const palette = palMod.createPaletteProvider({ loadBundled: async (_m, file) => new Uint8Array(fs.readFileSync(path.join(REPO, 'vendor', file))) });
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    for (const b of builds) {
      const s = core.applyCombinedPreset('DiamondSoul');
      s.fuse.seed = b.seed ?? 424242;
      let d = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
      for (const [id, params] of Object.entries(b.mods ?? {})) {
        d = core.setDiamondModEnabled(d, id, true);
        for (const [k, v] of Object.entries(params ?? {})) d = core.setDiamondParam(d, id, k, v);
      }
      const r = await core.generateCombined(rom, { ...s, diamond: d }, { fuse, qol, palette, diamond: diamond.diamondLayer }, { identity, presetId: 'DiamondSoul', diamondTest: true });
      const file = path.join(dir, `${b.name}.gba`);
      fs.writeFileSync(file, r.rom);
      const meta = {
        name: b.name, base: 'ruleset', seed: s.fuse.seed, file, crc32: core.crc32Hex(core.crc32(r.rom)), palette: s.palette ?? 'vanilla',
        mods: Object.fromEntries(core.activeDiamondMods(d).map((m) => [m, {}])), targets: gym.findGymTargets(r.rom),
        spoiler: r.spoiler.split('\n').filter((l) => /DiamondSoul|Headhunter|Gym|TEST BUILD/.test(l)), warnings: r.warnings ?? [], link: core.encodeShareQuery({ ...s, diamond: d }),
      };
      fs.writeFileSync(path.join(dir, `${b.name}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: headhunterForms-roms.mjs --out <dir> --build <base>[:<config>[:<seed>]] ...');
    process.exitCode = 1;
  } else {
    const all = builds.map(parseBuild);
    const plain = all.filter((b) => b.base !== 'ruleset');
    const rs = all.filter((b) => b.base === 'ruleset');
    (async () => [...(plain.length ? await buildRoms({ rom: args.rom, out: args.out, builds: plain }) : []), ...(rs.length ? await buildRulesetRoms({ rom: args.rom, out: args.out, builds: rs }) : [])])().then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, headhunter: m.targets.find((t) => t.id === 'headhunter'), spoiler: m.spoiler.filter((l) => /Headhunter/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
