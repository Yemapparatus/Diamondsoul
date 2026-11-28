#!/usr/bin/env node
// tools/emu/scripts/weaponPerKill-roms.mjs - builds the DiamondSoul TEST BUILD ROMs for the emulator smoke test of
// "New weapon at every boss kill" (weaponPerKill) and "New armor at every boss kill" (armorPerKill, the weapon
// module's second consumer since 2026-10-24): the DEBUG boss gym plus the mods, on the baselines they must work with,
// through the project's own TypeScript code (Vite's SSR loader, like gym-roms.mjs).
//
//   node tools/emu/scripts/weaponPerKill-roms.mjs --out <dir> [--rom <clean ROM>] [--variant <name> ...]
//
// Variants (default: all). The weapon-only ones before 2026-10-24 keep the order they were smoke-tested with
// (by kill number, explicit since the default became "by boss"), so they are the refactored module's regression runs:
//   vanilla     the clean ROM + DiamondSoul (no QoL: each kill only swaps the weapon), by kill number
//   cs2026      Fuse CopperSoul2026 + QoL CopperSoul (gear reset: mirror on), Fuse first, seed 777, by kill number
//   cs2026-qf   the same, QoL first, seed 424242
//   byboss      CopperSoul2026 + QoL, seed 99: per boss, escalating tiers, Julius not counted, mirror off
//   roll        the clean ROM, the test option "rolled at each kill" (private PRNG), no name, no sound
//   cs2026-bb   CopperSoul2026 + QoL, seed 777, the weapon at its defaults (by boss since 2026-10-24)
//   armor       CopperSoul2026 + QoL, seed 777, the armor alone at its defaults (by boss, mirror on)
//   both        CopperSoul2026 + QoL, seed 777, the weapon and the armor at their defaults (one QoL literal, both popups)
//   both-bk     CopperSoul2026 + QoL, QoL first, seed 424242, both by kill number; Julius counts for the weapon only
//   both-quiet  CopperSoul2026 + QoL, seed 777, both by boss without their names (pickup sounds only)
//   ruleset, ruleset-qf   the combined preset "DiamondSoul" (the weapon and the armor on, by boss) plus the gym
// Each variant writes <dir>/wk-<variant>.gba and a .json sidecar: settings, spoiler lines, written ranges, the gym
// targets (gym-matrix.mjs format) and the expectations the smoke test checks against (the option blocks as the
// engine wrote them, decoded: kill / boss tables, mask, flags; the ROM starters; the QoL literal address).
// ROMs are derived from the user's ROM: keep <dir> outside the project.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { safeOutDir } from './roomEffects-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

// params: the weapon's parameters (weapon: false = the weapon mod off); armor: the armor's parameters (absent = off)
export const WK_VARIANTS = {
  vanilla: { base: 'clean', seed: 777, params: { order: 'byKill' } },
  cs2026: { preset: 'CopperSoul2026', seed: 777, order: 'fuse-then-qol', params: { order: 'byKill' } },
  'cs2026-qf': { preset: 'CopperSoul2026', seed: 424242, order: 'qol-then-fuse', params: { order: 'byKill' } },
  byboss: { preset: 'CopperSoul2026', seed: 99, order: 'fuse-then-qol', params: { order: 'byBoss', pool: 'escalate', countJulius: false, mirror: false } },
  roll: { base: 'clean', seed: 5, params: { order: 'roll', showName: false, sound: false } },
  'cs2026-bb': { preset: 'CopperSoul2026', seed: 777, order: 'fuse-then-qol', params: {} },
  armor: { preset: 'CopperSoul2026', seed: 777, order: 'fuse-then-qol', weapon: false, params: {}, armor: {} },
  both: { preset: 'CopperSoul2026', seed: 777, order: 'fuse-then-qol', params: {}, armor: {} },
  'both-bk': { preset: 'CopperSoul2026', seed: 424242, order: 'qol-then-fuse', params: { order: 'byKill' }, armor: { order: 'byKill', countJulius: false } },
  // since the review of 2026-10-24: both by boss without their names (the weapon's pickup sound at its grant, the
  // armor's after the gap: never two in one frame)
  'both-quiet': { preset: 'CopperSoul2026', seed: 777, order: 'fuse-then-qol', params: { showName: false }, armor: { showName: false } },
  // the combined preset "DiamondSoul" (every ruleset mod, Kaizo Graham from vendor/diamond/kaizoGraham; the weapon and,
  // since 2026-10-24, the armor at their defaults) plus the gym (god mode), in both patch orders
  ruleset: { preset: 'DiamondSoul', seed: 31337, order: 'fuse-then-qol', keepDiamond: true, params: {} },
  'ruleset-qf': { preset: 'DiamondSoul', seed: 31337, order: 'qol-then-fuse', keepDiamond: true, params: {} },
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

/** The project modules this script needs, loaded through Vite (aliases such as @vendor resolve like in the app). */
export async function loadWkProject() {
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
    wk: await load('/src/engines/diamond/mods/weaponPerKill.ts'),
    ak: await load('/src/engines/diamond/mods/armorPerKill.ts'),
    fuse: await load('/src/engines/fuse/index.ts'),
    qol: await load('/src/engines/qol/index.ts'),
    adapter: await load('/src/engines/diamond/relinkAdapter/index.ts'),
    close: () => server.close(),
  };
}

/**
 * The armor consumer's option block (ak_opts, the same layout as wk_opts), decoded: all zero (flags 0) when the armor
 * mod is off. `ak` = src/engines/diamond/mods/armorPerKill.ts (null: names and starter read with the fixed addresses).
 */
export function armorExpectations(wk, diamond, rom, ak = null) {
  const GBA = 0x08000000;
  const sym = diamond.DS_TEMPLATES.weaponPerKill.symbols;
  // ak_opts sits right after wk_opts (the assembler names the address wk_opts_end too)
  const opts = diamond.DS_LAYOUT.rom.start + parseInt(sym.ak_opts ?? sym.wk_opts_end, 16);
  const o = opts - GBA;
  const npool = rom[o + wk.WK_OPT.npool];
  // body armor: records of 20 bytes at 0x085063B0 (+0 u16 item id, +0x0B DEF), names through the item string table
  const count = 25;
  const u16 = (x) => rom[x - GBA] | (rom[x - GBA + 1] << 8);
  const info = ak ? ak.readArmors(rom) : null;
  const names = [];
  const defs = [];
  for (let a = 0; a < count; a++) {
    const rec = 0x085063b0 + a * 20;
    defs.push(rom[rec + 0x0b - GBA]);
    names.push(info ? info[a].name : wk.gameString(rom, u16(0x08506734 + u16(rec) * 2)));
  }
  return {
    optsAddr: hex(opts),
    flags: rom[o + wk.WK_OPT.flags],
    mode: rom[o + wk.WK_OPT.mode],
    mask: rom[o + wk.WK_OPT.mask] | (rom[o + wk.WK_OPT.mask + 1] << 8),
    sound: rom[o + wk.WK_OPT.sound] | (rom[o + wk.WK_OPT.sound + 1] << 8),
    kill: [...rom.slice(o + wk.WK_OPT.kill, o + wk.WK_OPT.kill + wk.WK_KILL_SLOTS)],
    boss: [...rom.slice(o + wk.WK_OPT.boss, o + wk.WK_OPT.boss + wk.WK_BOSS_SLOTS)],
    pool: [...rom.slice(o + wk.WK_OPT.pool, o + wk.WK_OPT.pool + npool)],
    starter: rom[0x0801457e - GBA],
    count,
    names,
    defs,
  };
}

/** The option blocks and the module RAM layout, decoded from a built ROM (what the smoke test compares with). */
export function expectations(wk, diamond, rom, ak = null) {
  const GBA = 0x08000000;
  const opts = diamond.DS_LAYOUT.rom.start + parseInt(diamond.DS_TEMPLATES.weaponPerKill.symbols.wk_opts, 16);
  const o = opts - GBA;
  const flags = rom[o + wk.WK_OPT.flags];
  const kill = [...rom.slice(o + wk.WK_OPT.kill, o + wk.WK_OPT.kill + wk.WK_KILL_SLOTS)];
  const boss = [...rom.slice(o + wk.WK_OPT.boss, o + wk.WK_OPT.boss + wk.WK_BOSS_SLOTS)];
  const npool = rom[o + wk.WK_OPT.npool];
  const pool = [...rom.slice(o + wk.WK_OPT.pool, o + wk.WK_OPT.pool + npool)];
  const names = wk.readWeapons(rom).map((x) => x.name);
  const pool0 = diamond.DS_LAYOUT.owned.qolCodePool;
  return {
    optsAddr: hex(opts),
    flags,
    mode: rom[o + wk.WK_OPT.mode],
    mask: rom[o + wk.WK_OPT.mask] | (rom[o + wk.WK_OPT.mask + 1] << 8),
    sound: rom[o + wk.WK_OPT.sound] | (rom[o + wk.WK_OPT.sound + 1] << 8),
    kill,
    boss,
    pool,
    starter: wk.startingWeapon(rom),
    accessory: rom[0x08014586 - GBA],
    names,
    qolLiteral: wk.findGearResetLiteral(rom, pool0).map((a) => hex(a)),
    ramMirrorPointers: (() => {
      // words in the QoL code pool that point at the RAM copy (the re-pointed literal)
      const out = [];
      for (let a = pool0.start; a < pool0.endExclusive; a += 4) {
        const v = (rom[a - GBA] | (rom[a - GBA + 1] << 8) | (rom[a - GBA + 2] << 16) | (rom[a - GBA + 3] << 24)) >>> 0;
        if (v === wk.WK_RAM.mirror) out.push(hex(a));
      }
      return out;
    })(),
    armor: armorExpectations(wk, diamond, rom, ak),
  };
}

export async function buildWeaponRoms(args) {
  const romPath = args.rom || process.env.AOS_ROM;
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const outDir = safeOutDir(args.out || '.');
  const names = args.variant?.length ? args.variant : Object.keys(WK_VARIANTS);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadWkProject();
  const results = [];
  try {
    const { core, diamond, gym } = p;
    const { wk, ak } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    let fuseEngine = null;
    let qolEngine = null;
    let kaizoLoaded = false;
    for (const name of names) {
      const v = WK_VARIANTS[name];
      if (!v) throw new Error(`unknown variant ${name}; one of ${Object.keys(WK_VARIANTS).join(', ')}`);
      const seed = args.seed ? Number(args.seed) : v.seed;
      if (v.keepDiamond && !kaizoLoaded) {
        const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
        const added = p.adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
        if (!added.ok) throw new Error(added.error);
        kaizoLoaded = true;
      }
      let d = core.setDiamondModEnabled(v.keepDiamond ? core.applyCombinedPreset(v.preset).diamond : { enabled: true }, 'gym', true);
      if (v.keepDiamond) d = core.setDiamondParam(d, 'gym', 'god', true);
      if (!v.keepDiamond) d = core.setDiamondModEnabled(d, 'weaponPerKill', v.weapon !== false);
      for (const [k, val] of Object.entries(v.params)) d = core.setDiamondParam(d, 'weaponPerKill', k, val);
      if (v.armor) {
        d = core.setDiamondModEnabled(d, 'armorPerKill', true);
        for (const [k, val] of Object.entries(v.armor)) d = core.setDiamondParam(d, 'armorPerKill', k, val);
      }
      let out;
      let spoiler;
      let writes = null;
      let fuseOptions = null;
      if (v.base === 'clean') {
        const r = diamond.applyDiamond(rom, d, { seed, cleanRom: rom, test: true });
        out = r.rom;
        spoiler = r.spoiler;
        writes = r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner }));
      } else {
        fuseEngine ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qolEngine ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(v.preset);
        s.fuse.seed = seed;
        s.palette = 'vanilla'; // the DiamondSoul preset sets Symphony of the Colors (2026-10-22); no palette engine here
        Object.assign(s.fuse.options, v.fuse ?? {});
        if (v.order) s.order = v.order;
        s.diamond = d;
        fuseOptions = { startweap: s.fuse.options.startweap, startarm: s.fuse.options.startarm, weaponstat: s.fuse.options.weaponstat, order: s.order, qol: s.qol ? v.preset : null, gearReset: !!s.qol?.enableBossKillGearReset };
        const r = await core.generateCombined(rom, s, { fuse: fuseEngine, qol: qolEngine }, { identity, diamondTest: true });
        out = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /DiamondSoul|Weapons per boss kill|Armor per boss kill|TEST BUILD|markers|Not in effect/.test(l));
        writes = r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null;
      }
      const tag = args.seed ? `${name}-${seed}` : name;
      const file = path.join(outDir, `wk-${tag}.gba`);
      fs.writeFileSync(file, out);
      const targets = gym.findGymTargets(v.base === 'clean' ? rom : out);
      const meta = { variant: name, seed, file, crc32: core.crc32Hex(core.crc32(out)), fuse: fuseOptions, params: v.params, armorParams: v.armor ?? null, spoiler, writes, targets, expect: expectations(wk, diamond, out, ak) };
      fs.writeFileSync(path.join(outDir, `wk-${tag}.json`), JSON.stringify(meta, null, 1));
      results.push(meta);
    }
  } finally {
    await p.close();
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildWeaponRoms(parseArgs(process.argv.slice(2))).then(
    (r) => console.log(JSON.stringify(r.map((m) => ({ variant: m.variant, file: m.file, crc32: m.crc32, fuse: m.fuse, spoiler: m.spoiler.filter((l) => /Weapons|Armor|Not in effect/.test(l)) })), null, 1)),
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
