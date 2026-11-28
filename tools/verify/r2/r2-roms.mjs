#!/usr/bin/env node
// tools/verify/r2/r2-roms.mjs - builds the round-2 verifier's ROMs: the combined preset "DiamondSoul" exactly as the
// page applies it (the patch order is NOT set here: it must come from the preset), per fresh seed:
//   rs-<seed>.gba            production ROM (no test values)
//   rs-<seed>-gym.gba        the same settings + the DEBUG gym (god mode): the user's -DSTEST play-test build
//   rs-<seed>-gym-nolabel.gba  (first seed only) the gym build with Windy / bouncy arenas' shared "label" off
// and per seed the DS-off identity check: the same settings with the DiamondSoul layer off against the ORIGINAL
// tools composed QoL first (tools/re/qol-headless.js, then tools/re/fuse-headless.js engine 'ui' on its output,
// like the e2e test) - the result is in the sidecar, no extra ROM is kept.
//
//   node tools/verify/r2/r2-roms.mjs --out <scratch dir> --seed A --seed B --seed C [--no-identity] [--no-label-variant]
// Each ROM gets <name>.json (settings, spoiler, hooks, gym targets, weapon option block address, speed config address,
// the four shared boss types' room records with a teleport placement) and <name>.spoiler.txt.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { GBA, REPO, hex, installedHooks, loadProject, outDir } from './r2-lib.mjs';

const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);
const seeds = [];
let out = null;
let identity = true;
let labelVariant = true;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out') out = argv[++i];
  else if (argv[i] === '--seed') seeds.push(Number(argv[++i]));
  else if (argv[i] === '--no-identity') identity = false;
  else if (argv[i] === '--no-label-variant') labelVariant = false;
}
const dir = outDir(out);
const romPath = process.env.AOS_ROM;
if (!romPath || !fs.existsSync(romPath)) throw new Error('set AOS_ROM to the clean ROM');
if (!seeds.length) throw new Error('--seed N (one or more)');
const clean = new Uint8Array(fs.readFileSync(romPath));

const p = await loadProject();
const results = [];
try {
  const core = await p.load('/src/core/index.ts');
  const diamond = await p.load('/src/engines/diamond/index.ts');
  const gym = await p.load('/src/engines/diamond/mods/gym.ts');
  const fuseMod = await p.load('/src/engines/fuse/index.ts');
  const qolMod = await p.load('/src/engines/qol/index.ts');
  const adapter = await p.load('/src/engines/diamond/relinkAdapter/index.ts');
  const { sharedTypeRecords } = await import('../../emu/scripts/enemySpeed-lib.mjs');
  const idn = core.identifyRom(clean);
  if (!idn.isCleanUsa) throw new Error('AOS_ROM is not the clean USA ROM');
  const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
  const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
  if (!added.ok) throw new Error(added.error);
  const fuse = await fuseMod.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
  const qol = qolMod.createQolEngine();
  const sym = (mod, s) => 0x087b0000 + parseInt(diamond.DS_TEMPLATES[mod].symbols[s], 16);

  const sidecar = (name, seed, s, r, extra = {}) => {
    const rooms = gym.readRooms(r.rom);
    const entries = new Map();
    for (const rm of rooms) for (const d of rm.doors) entries.set(d.dest, [...(entries.get(d.dest) ?? []), { camX: d.camX, camY: d.camY }]);
    const shared = sharedTypeRecords(Buffer.from(r.rom)).map((rec) => {
      const room = rooms.find((x) => x.sector === rec.sector && x.room === rec.room);
      const place = room ? gym.gymPlacement(room, Math.max(24, rec.x - 56), rec.y, entries.get(room.ptr) ?? []) : null;
      return { ...rec, place };
    });
    const lines = r.spoiler.split('\n');
    fs.writeFileSync(path.join(dir, `${name}.spoiler.txt`), r.spoiler);
    return {
      name,
      seed,
      order: s.order,
      filename: r.filename,
      crc32: core.crc32Hex(core.crc32(r.rom)),
      warnings: r.warnings,
      link: core.encodeShareQuery(s),
      matched: core.matchCombinedPreset(s, 'DiamondSoul')?.id ?? null,
      hooks: installedHooks(r.rom),
      bans: s.qol?.equipmentBans?.weapons ?? [],
      gearReset: !!s.qol?.enableBossKillGearReset,
      wkOpts: hex(sym('weaponPerKill', 'wk_opts')),
      spdConfig: hex(sym('enemySpeed', 'spd_config')),
      targets: gym.findGymTargets(r.rom),
      spoilerHead: lines.slice(0, lines.findIndex((l) => l.startsWith('---- Fuse randomizer log'))),
      sharedRecords: shared,
      ...extra,
    };
  };
  const write = (name, bytes, meta) => {
    fs.writeFileSync(path.join(dir, `${name}.gba`), bytes);
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(meta, null, 1));
    results.push({ name, crc32: meta.crc32, filename: meta.filename, order: meta.order, hooks: hex(meta.hooks, 4), warnings: meta.warnings, identity: meta.identity });
  };

  for (const [si, seed] of seeds.entries()) {
    // ---- the production ROM, as the page makes it with the preset picked
    const s = core.applyCombinedPreset('DiamondSoul');
    const presetOrder = s.order;
    s.fuse.seed = seed;
    const prod = await core.generateCombined(clean, s, { fuse, qol }, { identity: idn, presetId: 'DiamondSoul' });
    const meta = sidecar(`rs-${seed}`, seed, s, prod, { kind: 'production', presetOrder });

    // ---- DS off: identical to the originals composed QoL first
    if (identity) {
      const off = { ...s, diamond: { ...s.diamond, enabled: false } };
      const ours = await core.generateCombined(clean, off, { fuse, qol }, { identity: idn });
      const fh = require(path.join(REPO, 'tools/re/fuse-headless.js'));
      const qh = require(path.join(REPO, 'tools/re/qol-headless.js'));
      const q = qh.patch(clean, { preset: 'IronSoul' });
      const f = await fh.generate({ rom: q, engine: 'ui', checksumPolicy: 'warn', query: fh.buildQuery({ v: core.FUSE_VERSION, ...s.fuse.options }, seed) });
      const same = Buffer.from(ours.rom).equals(Buffer.from(f.rom));
      // the order really matters for this preset: Fuse first gives a different ROM
      const fq = await core.generateCombined(clean, { ...off, order: 'fuse-then-qol' }, { fuse, qol }, { identity: idn });
      meta.identity = {
        order: off.order,
        oursCrc: core.crc32Hex(core.crc32(ours.rom)),
        originalsCrc: core.crc32Hex(core.crc32(f.rom)),
        identical: same,
        originalsFilename: f.filename,
        oursFilename: ours.filename,
        fuseFirstDiffers: !Buffer.from(fq.rom).equals(Buffer.from(ours.rom)),
        dsOnDiffers: !Buffer.from(prod.rom).equals(Buffer.from(ours.rom)),
      };
      try {
        qh.closeEnv?.();
      } catch {
        /* ignore */
      }
    }
    write(`rs-${seed}`, prod.rom, meta);

    // ---- the gym test build (the user's -DSTEST build): every other byte of the DiamondSoul block as in production
    const testBuild = async (d) => {
      let res = null;
      const layer = { apply: (r, st, ctx) => (res = diamond.diamondLayer.apply(r, st, ctx)) };
      const r = await core.generateCombined(clean, { ...s, diamond: d }, { fuse, qol, diamond: layer }, { identity: idn, presetId: 'DiamondSoul', diamondTest: true });
      return { r, res };
    };
    const gymOn = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
    const { r: tb, res } = await testBuild(gymOn);
    const gm = sidecar(`rs-${seed}-gym`, seed, { ...s, diamond: gymOn }, tb, { kind: 'gym test build', writes: res?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null });
    write(`rs-${seed}-gym`, tb.rom, gm);
    if (si === 0 && labelVariant) {
      const nl = core.setDiamondParam(gymOn, 'roomEffects', 'label', false);
      const { r: nb } = await testBuild(nl);
      write(`rs-${seed}-gym-nolabel`, nb.rom, sidecar(`rs-${seed}-gym-nolabel`, seed, { ...s, diamond: nl }, nb, { kind: 'gym test build, label off' }));
    }
  }
} finally {
  await p.close();
}
console.log(JSON.stringify(results, null, 1));
