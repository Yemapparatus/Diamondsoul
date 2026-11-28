#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/roms.mjs - VERIFIER (emulator stress skeptic) for "Double Balore (both at once)":
// builds DiamondSoul TEST BUILD ROMs (boss gym on) through the project's own code (Vite SSR), into a scratch directory
// outside the project:
//   v-std          clean ROM + gym + doubleBaloreTogether (defaults: 70 %, mirrored, mirror on, throttle normal)
//   v-p10-offset   the same, copy 10 % HP (minimum), offset placement (faces overlap)
//   v-toff         the same with throttle off
//   v-light        the same with throttle light
//   v-strict       the same with throttle strict
//   v-all-fast     every DiamondSoul mod at once (diamond-all-lib allModsSettings, test), Double Balore (second round)
//                  off, this mod on, the Balore challenge "both" (windy + bouncy); afterwards the speed module's class
//                  byte of enemy 0x6D is patched to 8 (+100 %, every frame a second update) in the scratch ROM
//   cs-soft-pal    CopperSoul2026 seed 424242 + QoL (softcore on) + palette mod (Symphony of the Colors) + every mod
//                  (as v-all-fast, but the speed roll as rolled) with this mod on
//   area-all       Fuse Area seed 4242 (boss shuffle / door rando) + every mod with this mod on
//
//   node tools/verify/doubleBaloreTogether/roms.mjs --out <scratch dir> [--only a,b]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { allModsSettings } from '../../emu/scripts/diamond-all-lib.mjs';
import { safeOutDir } from '../../emu/scripts/juliusTwin-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));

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

function only(core, params = {}) {
  let d = core.setDiamondModEnabled({ enabled: true }, 'gym', true);
  d = core.setDiamondModEnabled(d, 'doubleBaloreTogether', true);
  for (const [k, v] of Object.entries(params)) d = core.setDiamondParam(d, 'doubleBaloreTogether', k, v);
  return d;
}

function allWith(core, baloreEffect = 'both') {
  let d = allModsSettings(core, { test: true });
  d = core.setDiamondModEnabled(d, 'doubleBalore', false);
  d = core.setDiamondModEnabled(d, 'doubleBaloreTogether', true);
  d = core.setDiamondParam(d, 'balore', 'roomEffect', baloreEffect);
  return d;
}

function list(core) {
  return [
    { name: 'v-std', base: 'vanilla', settings: only(core) },
    { name: 'v-p10-offset', base: 'vanilla', settings: only(core, { copyHpPercent: 10, placement: 'offset' }) },
    { name: 'v-toff', base: 'vanilla', settings: only(core, { throttle: 'off' }) },
    { name: 'v-light', base: 'vanilla', settings: only(core, { throttle: 'light' }) },
    { name: 'v-strict', base: 'vanilla', settings: only(core, { throttle: 'strict' }) },
    { name: 'v-all-fast', base: 'vanilla', settings: allWith(core, 'both'), baloreSpeedClass: 8 },
    { name: 'cs-soft-pal', base: 'CopperSoul2026', seed: 424242, softcore: true, palette: true, settings: allWith(core, 'windy') },
    { name: 'area-all', base: 'fuse:Area', seed: 4242, settings: allWith(core, 'bouncy') },
  ];
}

async function loadProject() {
  const server = await createServer({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  const load = (m) => server.ssrLoadModule(m);
  return { load, core: await load('/src/core/index.ts'), diamond: await load('/src/engines/diamond/index.ts'), gym: await load('/src/engines/diamond/mods/gym.ts'), fuse: await load('/src/engines/fuse/index.ts'), qol: await load('/src/engines/qol/index.ts'), close: () => server.close() };
}

/** Patches the speed module's class byte of one enemy type in a built ROM (scratch only). */
function patchSpeedClass(rom, id, cls) {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/templates/enemySpeed.json'), 'utf8'));
  const at = 0x7b0000 + parseInt(tpl.symbols.spd_config, 16);
  const before = rom[at + 0x18 + id];
  rom[at] = 1; // enabled
  rom[at + 0x18 + id] = cls;
  return { at: '0x' + (0x08000000 + at + 0x18 + id).toString(16), before, after: cls };
}

async function main() {
  const a = args();
  const romPath = a.rom || process.env.AOS_ROM;
  if (!romPath) throw new Error('no ROM: --rom or AOS_ROM');
  const out = safeOutDir(a.out || '.');
  const p = await loadProject();
  try {
    const { core, diamond, gym } = p;
    const clean = new Uint8Array(fs.readFileSync(romPath));
    const identity = core.identifyRom(clean);
    if (!identity.isCleanUsa) throw new Error('not the clean USA ROM');
    let builds = list(core);
    if (a.only) {
      const want = new Set(String(a.only).split(','));
      builds = builds.filter((b) => want.has(b.name));
    }
    let fuse = null;
    let qol = null;
    let palette = null;
    for (const b of builds) {
      const t0 = Date.now();
      const norm = core.normalizeDiamondSettings(b.settings);
      if (!norm.mods.doubleBaloreTogether?.enabled || norm.mods.doubleBalore?.enabled) throw new Error(`${b.name}: settings do not have doubleBaloreTogether alone (${JSON.stringify({ dbt: norm.mods.doubleBaloreTogether?.enabled, db: norm.mods.doubleBalore?.enabled })})`);
      let rom;
      let spoiler;
      let res = null;
      if (b.base === 'vanilla') {
        res = diamond.applyDiamond(clean, b.settings, { seed: b.seed ?? 424242, cleanRom: clean, test: true });
        rom = res.rom;
        spoiler = res.spoiler;
      } else {
        fuse ??= await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        qol ??= p.qol.createQolEngine();
        const s = core.applyCombinedPreset(b.base);
        s.fuse.seed = b.seed;
        if (b.softcore && s.qol) s.qol.enableSoftcore = true;
        if (b.palette) s.palette = 'symphony';
        s.diamond = b.settings;
        const providers = { fuse, qol, diamond: { apply: (r, ds, ctx) => (res = diamond.diamondLayer.apply(r, ds, ctx)) } };
        if (b.palette) {
          palette ??= (await p.load('/src/engines/palette/index.ts')).createPaletteProvider({ loadBundled: async () => new Uint8Array(fs.readFileSync(path.join(REPO, 'vendor/palettes/symphony-of-the-colors-v1.0.bps'))) });
          providers.palette = palette;
        }
        const r = await core.generateCombined(clean, s, providers, { identity, diamondTest: true });
        rom = r.rom;
        spoiler = r.spoiler.split('\n').filter((l) => /Balore|DiamondSoul|TEST BUILD|Softcore|palette|Palette/i.test(l));
        b.softcoreOn = !!s.qol?.enableSoftcore;
      }
      let speedPatch = null;
      if (b.baloreSpeedClass != null) {
        rom = new Uint8Array(rom);
        speedPatch = patchSpeedClass(rom, 0x6d, b.baloreSpeedClass);
      }
      const file = path.join(out, `${b.name}.gba`);
      fs.writeFileSync(file, rom);
      let targets = [];
      try {
        targets = gym.findGymTargets(b.base === 'vanilla' ? clean : rom);
      } catch (e) {
        targets = { error: e.message };
      }
      const meta = { name: b.name, base: b.base, seed: b.seed ?? 424242, softcore: !!b.softcoreOn, palette: !!b.palette, speedPatch, file, crc32: core.crc32Hex(core.crc32(rom)), targets, spoiler, warnings: res?.warnings, writes: res?.writes?.map((w) => ({ start: '0x' + w.start.toString(16), end: '0x' + w.endExclusive.toString(16), owner: w.owner })), diamond: b.settings };
      fs.writeFileSync(path.join(out, `${b.name}.json`), JSON.stringify(meta, null, 1));
      const bt = Array.isArray(targets) ? targets.find((t) => t.id === 'balore') : null;
      console.log(JSON.stringify({ name: b.name, crc32: meta.crc32, ms: Date.now() - t0, balore: bt && `${bt.room}>${bt.bossRoom} ${bt.method}`, speedPatch, spoiler: (Array.isArray(spoiler) ? spoiler : []).filter((l) => /Balore/.test(l)), warnings: res?.warnings }));
    }
  } finally {
    await p.close();
  }
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});
