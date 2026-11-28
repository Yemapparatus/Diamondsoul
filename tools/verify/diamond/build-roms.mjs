#!/usr/bin/env node
// tools/verify/diamond/build-roms.mjs - VERIFIER: builds DiamondSoul test ROMs for the emulator skeptic runs
// (emu-skeptic.mjs): every mod alone (+ the gym, god mode OFF at boot) and every mod at once, on the vanilla map and on
// combined baselines (CopperSoul2026 + QoL CopperSoul + QoL softcore; Fuse Area with boss shuffle, several seeds).
//
//   node tools/verify/diamond/build-roms.mjs --out <scratch dir> [--only name,name] [--list]
//
// ROM-derived files go only to --out (refused inside the project). Uses the project's own code via Vite SSR.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject } from '../../emu/scripts/gym-roms.mjs';
import { allModsSettings } from '../../emu/scripts/diamond-all-lib.mjs';
import { safeOutDir } from '../../emu/scripts/roomEffects-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
const OTHER_ARENA = ['creakingSkull', 'manticore', 'headhunter', 'death', 'julius', 'graham', 'chaos'];

function args() {
  const a = {};
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (!v[i].startsWith('--')) continue;
    const k = v[i].slice(2);
    if (v[i + 1] === undefined || v[i + 1].startsWith('--')) a[k] = true;
    else a[k] = v[++i];
  }
  return a;
}

function gymOnly(core) {
  let d = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
  d = core.setDiamondParam(d, 'gym', 'god', false);
  return d;
}

function single(core, id) {
  let d = gymOnly(core);
  d = core.setDiamondModEnabled(d, id, true);
  if (id === 'roomEffects') for (const b of OTHER_ARENA) d = core.setDiamondBossParam(d, 'roomEffects', 'bosses', b, 'random');
  if (id === 'swarms') for (const b of ['creakingSkull', 'manticore']) d = core.setDiamondBossParam(d, 'swarms', 'bosses', b, 'random');
  return d;
}

function all(core) {
  let d = allModsSettings(core, { test: true });
  d = core.setDiamondParam(d, 'gym', 'god', false);
  return d;
}

/** Every mod on with (almost) every NON-default switch, to run the alternative code paths. */
function variants(core, which) {
  let d = all(core);
  const P = (m, k, v) => (d = core.setDiamondParam(d, m, k, v));
  if (which === 1) {
    P('chaosDvd', 'speed', 400); P('chaosDvd', 'when', 'spikesOnly'); P('chaosDvd', 'bounds', 'eyes'); P('chaosDvd', 'flash', true); P('chaosDvd', 'start', 'up-left');
    P('chaosDesperation', 'threshold', 2950); P('chaosDesperation', 'extraSnakes', 2); P('chaosDesperation', 'cue', false);
    P('enemySpeed', 'profile', 'allplus'); P('enemySpeed', 'budget', 46); P('enemySpeed', 'tag', 'text');
    P('roomEffects', 'warmupFrames', 0); P('roomEffects', 'dust', false); P('roomEffects', 'holdJumpBounce', false); P('roomEffects', 'doubleJumpCancel', false); P('roomEffects', 'rollPerEntry', true);
    for (const b of OTHER_ARENA) d = core.setDiamondBossParam(d, 'roomEffects', 'bosses', b, 'both');
    P('swarms', 'rollPerEntry', true); P('swarms', 'swarmMax', 4); P('swarms', 'swarmReserve', 4); P('swarms', 'ghostDelay', 20); P('swarms', 'clearOnDefeat', false); P('swarms', 'warmupFrames', 0);
    for (const m of ['greatArmor', 'bigGolem', 'legion']) { P(m, 'swarmMax', 4); P(m, 'swarmReserve', 4); P(m, 'roomEffect', 'both'); }
    P('balore', 'roomEffect', 'both');
    P('doubleHeadhunter', 'copyHpPercent', 100); P('doubleHeadhunter', 'appear', 'below50'); P('doubleHeadhunter', 'singleReward', false);
    P('deathSickles', 'level', 'hardest');
    P('grahamSpeed', 'percent', '100');
    P('juliusTwin', 'threshold', 3000); P('juliusTwin', 'mode', 'twin'); P('juliusTwin', 'twinHp', 3000); // fixed HP (the default mode again since 2026-10-20)
    P('weaponPerKill', 'order', 'roll'); P('weaponPerKill', 'pool', 'any'); P('weaponPerKill', 'atkFloorPercent', 0); P('weaponPerKill', 'mirror', false); P('weaponPerKill', 'countJulius', false); P('weaponPerKill', 'showName', false); P('weaponPerKill', 'sound', false); P('weaponPerKill', 'own', false); P('weaponPerKill', 'excludeOp', 'on');
  } else {
    P('chaosDvd', 'speed', 5); P('chaosDvd', 'start', 'down-right');
    P('chaosDesperation', 'threshold', 50);
    P('enemySpeed', 'profile', 'allminus'); P('enemySpeed', 'budget', 1); P('enemySpeed', 'includeBosses', false); P('enemySpeed', 'tag', 'none');
    P('roomEffects', 'warmupFrames', 600); P('roomEffects', 'stopAtKill', false);
    P('swarms', 'warmupFrames', 600); P('swarms', 'ghostDelay', 600); P('swarms', 'swarmMax', 1); P('swarms', 'swarmReserve', 30);
    for (const m of ['greatArmor', 'bigGolem', 'legion']) { P(m, 'swarm', 'ghost'); P(m, 'swarmMax', 1); P(m, 'swarmReserve', 30); }
    P('doubleHeadhunter', 'copyHpPercent', 10);
    P('deathSickles', 'level', 'harder');
    P('grahamSpeed', 'percent', '25');
    P('juliusTwin', 'mode', 'refill'); P('juliusTwin', 'threshold', 100); P('juliusTwin', 'twinHp', 100);
    P('weaponPerKill', 'order', 'byBoss'); P('weaponPerKill', 'pool', 'escalate'); P('weaponPerKill', 'atkFloorPercent', 100); P('weaponPerKill', 'excludeOp', 'off');
  }
  return d;
}

const MODS = ['chaosDvd', 'chaosDesperation', 'enemySpeed', 'roomEffects', 'swarms', 'greatArmor', 'bigGolem', 'doubleHeadhunter', 'deathSickles', 'legion', 'balore', 'grahamSpeed', 'juliusTwin', 'weaponPerKill'];

export function buildList(core) {
  const list = [];
  list.push({ name: 'v-gym', base: 'vanilla', settings: gymOnly(core) });
  for (const m of MODS) list.push({ name: `v-${m}`, base: 'vanilla', settings: single(core, m) });
  list.push({ name: 'v-all', base: 'vanilla', settings: all(core) });
  list.push({ name: 'cs-soft-all', base: 'CopperSoul2026', seed: 424242, softcore: true, settings: all(core) });
  list.push({ name: 'cs-soft-gym', base: 'CopperSoul2026', seed: 424242, softcore: true, settings: gymOnly(core) });
  for (const seed of [4242, 9001, 31337]) list.push({ name: `area-all-${seed}`, base: 'fuse:Area', seed, settings: all(core) });
  for (const seed of [4242, 31337]) list.push({ name: `area-gym-${seed}`, base: 'fuse:Area', seed, settings: gymOnly(core) });
  list.push({ name: 'v-variants1', base: 'vanilla', settings: variants(core, 1) });
  list.push({ name: 'v-variants2', base: 'vanilla', settings: variants(core, 2) });
  list.push({ name: 'cs-variants1', base: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse', softcore: true, settings: variants(core, 1) });
  list.push({ name: 'expert-all', base: 'fuse:AreaExpert', seed: 4242, settings: all(core) });
  for (const pid of ['speed-allplus', 'speed-allminus']) { let d = core.DIAMOND_PRESETS.find((p) => p.id === pid).settings(); d = core.setDiamondModEnabled(d, 'gym', true); list.push({ name: `v-${pid}`, base: 'vanilla', settings: d }); list.push({ name: `cs-${pid}`, base: 'CopperSoul2026', seed: 424242, settings: d }); }
  // production-like: the user-facing "DiamondSoul (test)" preset, no gym, on CopperSoul2026 + QoL
  list.push({ name: 'cs-prod-test', base: 'CopperSoul2026', seed: 424242, softcore: false, settings: core.DIAMOND_PRESETS.find((p) => p.id === 'test').settings() });
  return list;
}

async function main() {
  const a = args();
  const romPath = a.rom || process.env.AOS_ROM;
  if (!romPath) throw new Error('no ROM');
  const out = safeOutDir(a.out || '.');
  const p = await loadProject();
  try {
    const { core, diamond, gym } = p;
    const clean = new Uint8Array(fs.readFileSync(romPath));
    const identity = core.identifyRom(clean);
    if (!identity.isCleanUsa) throw new Error('not the clean USA ROM');
    let list = buildList(core);
    if (a.list) {
      console.log(list.map((b) => b.name).join('\n'));
      return;
    }
    if (a.only) {
      const want = new Set(String(a.only).split(','));
      list = list.filter((b) => want.has(b.name));
    }
    let fuse = null;
    let qol = null;
    for (const b of list) {
      const t0 = Date.now();
      let rom;
      let spoiler;
      let res = null;
      if (b.base === 'vanilla') {
        res = diamond.applyDiamond(clean, b.settings, { seed: b.seed ?? 424242, cleanRom: clean, test: core.diamondIsTestBuild(b.settings) });
        rom = res.rom;
        spoiler = res.spoiler;
      } else {
        fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qol ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(b.base);
        s.fuse.seed = b.seed;
        if (b.softcore && s.qol) s.qol.enableSoftcore = true;
        if (b.order) s.order = b.order;
        s.diamond = b.settings;
        const layer = { apply: (r, ds, ctx) => (res = diamond.diamondLayer.apply(r, ds, ctx)) };
        const r = await core.generateCombined(clean, s, { fuse, qol, diamond: layer }, { identity, diamondTest: core.diamondIsTestBuild(b.settings) });
        rom = r.rom;
        spoiler = r.spoiler.split('\n');
        b.qolOn = !!s.qol;
        b.softcoreOn = !!s.qol?.enableSoftcore;
      }
      const file = path.join(out, `${b.name}.gba`);
      fs.writeFileSync(file, rom);
      let targets = [];
      try {
        targets = gym.findGymTargets(b.base === 'vanilla' ? clean : rom);
      } catch (e) {
        targets = { error: e.message };
      }
      const meta = { name: b.name, base: b.base, seed: b.seed ?? 424242, softcore: !!b.softcoreOn, file, crc32: core.crc32Hex(core.crc32(rom)), targets, spoiler, warnings: res?.warnings, writes: res?.writes?.map((w) => `${w.owner} 0x${w.start.toString(16)}-0x${(w.endExclusive - 1).toString(16)}`), diamond: b.settings };
      fs.writeFileSync(path.join(out, `${b.name}.json`), JSON.stringify(meta, null, 1));
      console.log(JSON.stringify({ name: b.name, crc32: meta.crc32, ms: Date.now() - t0, targets: Array.isArray(targets) ? targets.map((t) => `${t.id}@${t.room}>${t.bossRoom}`).join(' ') : targets }));
    }
  } finally {
    await p.close();
  }
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
