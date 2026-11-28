#!/usr/bin/env node
// tools/emu/scripts/enemySpeed-roms.mjs - builds the DiamondSoul speed test ROMs (Plus or minus speed, Graham always
// faster; TEST BUILDS with the DEBUG boss gym) through the project's own TypeScript code, plus per-tier measurement
// variants (the class table rewritten in a scratch copy). Kaizo Graham's final-form speed has its own ROMs
// (kaizoGraham-roms.mjs: kg-final with the speed, kg-nospeed without).
//
//   node tools/emu/scripts/enemySpeed-roms.mjs --out <dir> [--rom <clean ROM>] [--set default|all|tiers|shared|ruleset|depth]
//        [--fuse-seed N] [--seed N ...] (ruleset seeds, default 31337 and 26)
//
// Set "default" (vanilla map unless noted):
//   es-base            gym only (the speed baseline)
//   es-allplus         every regular type at 150 % speed (no boss-only type; the four shared types' bosses too), text tags
//                      (125 % until 2026-10-22, when the faster rolls became 125-150 %)
//   es-allminus        every regular type at 50 % speed
//   es-graham50        Graham always faster +50 % only
//   es-graham100       Graham +100 % only
//   es-tier-<k>        es-allplus with every class = k (p5 .. p10 = 125 .. 150 %, the rolled faster tiers since
//                      2026-10-22; p3 p4 = 115 / 120 %, no longer rolled, kept as module checks; m5 .. m10 = 75 .. 50 %)
//   es-mild-cs2026     CopperSoul2026 + QoL seed 424242 + mild roll + Graham +50 % (Fuse names + tags)
//   es-wild-is         IronSoul + QoL seed 2 + wild roll (the DiamondSoul ruleset's base: many shortened names)
//   es-glyphlink       vanilla + wild roll with the retired 'glyph' tag style in the settings (must give text tags)
//   es-depth           es-allplus with Peeping Eye 0x06 at class 0 (enemySpeed-smoke.mjs depth: the eye alternates
//                      between the wrapper's fast path and its full path; THE STACK RULE of 2026-11-07)
//   es-depth-kaizo     Kaizo Graham alone (fusecv's bundled file): the wrapper with Graham's final-form class only
// Set "depth": es-allplus, es-depth and es-depth-kaizo only.
// Set "tiers": es-base, es-allplus and the tier variants only.
// Set "shared" (the four boss types that are also common enemies: Creaking Skull, Manticore, Great Armor, Big Golem;
// one roll per type for their common enemies and their boss; enemySpeed-shared-smoke.mjs): es-base, es-allplus,
// es-allminus, es-shared-<key>-p5 / -p10 / -m10 (es-allplus with only that type at 125 % / 150 % / 50 %), and on a Fuse
// enemy-rando seed (IronSoul + QoL: the QoL gear reset; enemy=RandomPM20, dead-end boss shuffle; --fuse-seed, default
// 7): es-fuse-base (gym only), es-fuse-allplus, es-fuse-allminus and es-fuse-<key>-p5 / -p10 / -m10 (the -m10 copies
// from the every-type-slower builds, so their names carry -Sp). Each sidecar JSON of the shared set also lists
// the four types' room records (common enemies with var A 0, bosses with var A != 0).
// Set "ruleset" (enemySpeed-shared-smoke.mjs ruleset): the DiamondSoul ruleset (the combined preset "DiamondSoul":
// IronSoul + QoL, swarms and windy / bouncy arenas at the four bosses, Kaizo Graham with fusecv's bundled file) with the
// DEBUG boss gym (god mode), per seed: es-rs-<seed>-off (the speed roll off), es-rs-<seed>-allplus (every regular type
// at 150 % since 2026-10-22, the four bosses too) and es-rs-<seed>-allminus (50 %). The sidecar also has the rolled
// arena effect and swarm kind per boss.
// Writes <name>.gba and <name>.json (targets, spoiler lines, written ranges, spd_config address). --rom defaults to
// $AOS_ROM. Keep --out outside the project (the scratchpad).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSpeedRoms, DS_ROM, hex, safeOutDir, sharedTypeRecords, tierVariant } from './enemySpeed-lib.mjs';
import { loadProject } from './gym-roms.mjs';
import { rolledFromSpoiler } from './ruleset-roms.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/**
 * Seeds of the ruleset set: each of the four bosses is windy on one and bouncy on the other (31337: windy, windy, windy,
 * bouncy; 26: bouncy, bouncy, bouncy, windy for Creaking Skull, Manticore, Great Armor, Big Golem).
 */
export const RULESET_SPEED_SEEDS = [31337, 26];

/**
 * Tier variants: class byte per name (k of 20 frames; 0x80 = slower). p5 .. p10 = the rolled faster tiers since
 * 2026-10-22 (125 .. 150 %); p3 / p4 (115 / 120 %) are no longer rolled and stay as checks of the module's k.
 */
export const TIERS = { p3: 0x03, p4: 0x04, p5: 0x05, p6: 0x06, p7: 0x07, p8: 0x08, p9: 0x09, p10: 0x0a, m5: 0x85, m6: 0x86, m7: 0x87, m8: 0x88, m9: 0x89, m10: 0x8a };
/** The four shared boss types (enemy id per key). */
export const SHARED = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45 };

/** Soma stands this far to the left of a measured common enemy (room pixels). */
export const MOB_DX = -56;

/**
 * Adds the four types' room records to a sidecar JSON, each with the teleport that puts Soma MOB_DX px beside it (the
 * gym's own placement rule: a camera the game uses itself where possible, Soma dropping onto the floor).
 */
function addRecords(gym, dir, name) {
  const file = path.join(dir, `${name}.json`);
  const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rom = fs.readFileSync(path.join(dir, `${name}.gba`));
  const rooms = gym.readRooms(rom);
  const entries = new Map();
  for (const r of rooms) for (const d of r.doors) entries.set(d.dest, [...(entries.get(d.dest) ?? []), { camX: d.camX, camY: d.camY }]);
  meta.sharedRecords = sharedTypeRecords(rom).map((rec) => {
    const room = rooms.find((r) => r.sector === rec.sector && r.room === rec.room);
    const place = room ? gym.gymPlacement(room, Math.max(24, rec.x + MOB_DX), rec.y, entries.get(room.ptr) ?? []) : null;
    return { ...rec, place };
  });
  fs.writeFileSync(file, JSON.stringify(meta, null, 1));
  return meta;
}

export async function buildShared({ rom, out, fuseSeed = 7 }) {
  const dir = safeOutDir(out);
  const metas = await buildSpeedRoms(rom, dir, [
    { name: 'es-base', base: 'vanilla', settings: {} },
    { name: 'es-allplus', base: 'vanilla', settings: { profile: 'allplus' } },
    { name: 'es-allminus', base: 'vanilla', settings: { profile: 'allminus' } },
    { name: 'es-fuse-base', base: 'IronSoul', seed: fuseSeed, settings: {} },
    { name: 'es-fuse-allplus', base: 'IronSoul', seed: fuseSeed, settings: { profile: 'allplus' } },
    { name: 'es-fuse-allminus', base: 'IronSoul', seed: fuseSeed, settings: { profile: 'allminus' } },
  ]);
  for (const [key, id] of Object.entries(SHARED)) {
    // -p5 / -p10: the bottom and the top of the faster range (125 / 150 %, since 2026-10-22)
    for (const t of ['p5', 'p10']) {
      tierVariant(path.join(dir, 'es-allplus.gba'), path.join(dir, `es-shared-${key}-${t}.gba`), { map: { [id]: TIERS[t] }, only: true });
      tierVariant(path.join(dir, 'es-fuse-allplus.gba'), path.join(dir, `es-fuse-${key}-${t}.gba`), { map: { [id]: TIERS[t] }, only: true });
    }
    // the -m10 copies come from the every-type-slower build, so the type's name carries -Sp
    tierVariant(path.join(dir, 'es-allminus.gba'), path.join(dir, `es-shared-${key}-m10.gba`), { map: { [id]: TIERS.m10 }, only: true });
    tierVariant(path.join(dir, 'es-fuse-allminus.gba'), path.join(dir, `es-fuse-${key}-m10.gba`), { map: { [id]: TIERS.m10 }, only: true });
  }
  const p = await loadProject();
  try {
    for (const n of ['es-base', 'es-allplus', 'es-allminus', 'es-fuse-base', 'es-fuse-allplus', 'es-fuse-allminus']) addRecords(p.gym, dir, n);
  } finally {
    await p.close();
  }
  return metas;
}

/**
 * The DiamondSoul ruleset with the gym (god mode) and the speed roll off / at 150 % / at 50 % for every regular type
 * (the four shared bosses included): the swarm + windy / bouncy fights of the four bosses with their speed changed.
 */
export async function buildRuleset({ rom: romPath, out, seeds = RULESET_SPEED_SEEDS }) {
  const dir = safeOutDir(out);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadProject();
  const adapter = await p.load('/src/engines/diamond/relinkAdapter/index.ts');
  const metas = [];
  try {
    const { core, diamond, gym } = p;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM`);
    const tar = path.join(REPO_ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    if (!added.ok) throw new Error(added.error);
    const fuse = await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO_ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = p.qol.createQolEngine();
    for (const seed of seeds) {
      for (const [variant, profile] of [['off', null], ['allplus', 'allplus'], ['allminus', 'allminus']]) {
        const s = core.applyCombinedPreset('DiamondSoul');
        s.fuse.seed = seed;
        s.palette = 'vanilla'; // the preset sets Symphony of the Colors since 2026-10-22; the speed runs don't need it
        let d = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
        if (profile) d = core.setDiamondParam(d, 'enemySpeed', 'profile', profile);
        else d = core.setDiamondModEnabled(d, 'enemySpeed', false);
        const r = await core.generateCombined(rom, { ...s, diamond: d }, { fuse, qol }, { identity, presetId: 'DiamondSoul', diamondTest: true });
        const lines = r.spoiler.split('\n');
        const name = `es-rs-${seed}-${variant}`;
        const file = path.join(dir, `${name}.gba`);
        fs.writeFileSync(file, r.rom);
        const meta = {
          name,
          base: 'DiamondSoul',
          seed,
          variant,
          file,
          crc32: core.crc32Hex(core.crc32(r.rom)),
          targets: gym.findGymTargets(r.rom),
          spoiler: lines.filter((l) => /Enemy speed|Room effects|Swarms|TEST BUILD|Kaizo/.test(l)),
          rolled: rolledFromSpoiler(lines),
          spdConfig: hex(DS_ROM + parseInt(diamond.DS_TEMPLATES.enemySpeed.symbols.spd_config, 16)),
          settings: { profile },
        };
        fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(meta, null, 1));
        metas.push(meta);
      }
    }
  } finally {
    await p.close();
  }
  return metas;
}

/** Peeping Eye's type (enemySpeed-smoke.mjs DEPTH_EYE): class 0 in es-depth. */
export const DEPTH_EYE_ID = 0x06;

/** es-depth and es-depth-kaizo (THE STACK RULE): from es-allplus in `dir`, and a Kaizo Graham build. */
export async function buildDepth({ rom, dir }) {
  const metas = await buildSpeedRoms(rom, dir, [{ name: 'es-depth-kaizo', base: 'vanilla', settings: { extra: ['kaizoGraham'] } }]);
  tierVariant(path.join(dir, 'es-allplus.gba'), path.join(dir, 'es-depth.gba'), { map: { [DEPTH_EYE_ID]: 0 } });
  return metas;
}

export async function buildAll({ rom, out, set = 'default', fuseSeed, seeds }) {
  if (set === 'shared') return buildShared({ rom, out, fuseSeed });
  if (set === 'ruleset') return buildRuleset({ rom, out, ...(seeds?.length ? { seeds } : {}) });
  const dir = safeOutDir(out);
  if (set === 'depth') {
    const metas = await buildSpeedRoms(rom, dir, [{ name: 'es-allplus', base: 'vanilla', settings: { profile: 'allplus' } }]);
    return [...metas, ...(await buildDepth({ rom, dir }))];
  }
  const builds = [
    { name: 'es-base', base: 'vanilla', settings: {} },
    { name: 'es-allplus', base: 'vanilla', settings: { profile: 'allplus' } },
  ];
  if (set !== 'tiers') {
    builds.push(
      { name: 'es-allminus', base: 'vanilla', settings: { profile: 'allminus' } },
      { name: 'es-graham50', base: 'vanilla', settings: { graham: 50 } },
      { name: 'es-graham100', base: 'vanilla', settings: { graham: 100 } },
      { name: 'es-mild-cs2026', base: 'CopperSoul2026', seed: 424242, settings: { profile: 'mild', graham: 50 } },
      { name: 'es-wild-is', base: 'IronSoul', seed: 2, settings: { profile: 'wild' } },
      { name: 'es-glyphlink', base: 'vanilla', seed: 9, settings: { profile: 'wild', tag: 'glyph' } },
    );
  }
  if (set === 'all') builds.push({ name: 'es-mild-graham', base: 'vanilla', settings: { profile: 'mild', graham: 25 } });
  const metas = await buildSpeedRoms(rom, dir, builds);
  const src = path.join(dir, 'es-allplus.gba');
  for (const [k, cls] of Object.entries(TIERS)) tierVariant(src, path.join(dir, `es-tier-${k}.gba`), { cls });
  if (set !== 'tiers') metas.push(...(await buildDepth({ rom, dir })));
  return metas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const seeds = argv.flatMap((a, i) => (a === '--seed' ? [Number(argv[i + 1])] : []));
  buildAll({ rom: opt('--rom', process.env.AOS_ROM), out: opt('--out'), set: opt('--set', 'default'), fuseSeed: Number(opt('--fuse-seed', 7)), seeds }).then(
    (r) => {
      for (const m of r) console.log(JSON.stringify({ name: m.name, crc32: m.crc32, rolled: m.rolled, spoiler: m.spoiler.filter((l) => /speed|Graham/.test(l)).map((l) => l.slice(0, 200)) }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
