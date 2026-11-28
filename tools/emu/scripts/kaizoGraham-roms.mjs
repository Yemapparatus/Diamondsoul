#!/usr/bin/env node
// tools/emu/scripts/kaizoGraham-roms.mjs - test ROMs for Kaizo Graham (fusecv's relink patch linked at fixed
// addresses by the relink adapter) and for the adapter itself on the relink SDK samples, built through the project's
// own TypeScript code (Vite SSR loader, gym-roms.mjs). docs/DIAMONDSOUL.md "Kaizo Graham", docs/EMULATOR-TESTS.md.
//
//   node tools/emu/scripts/kaizoGraham-roms.mjs --out <dir> [--rom <clean ROM>] [--set graham|final|sdk|all]
//
// Set "final": kg-final and kg-nospeed only (kaizoGraham-smoke.mjs final).
//
// Set "graham" (TEST BUILDS with the DEBUG boss gym, vanilla map unless noted):
//   kg-base          gym only (Graham's vanilla patterns, the baseline)
//   kg-final         Kaizo Graham, final version (graham_kaizo20250930.tar; 8-byte r3 stubs from layout.json), with
//                    its final-form speed (+25 %, the default since 2026-10-20)
//   kg-nospeed       the same with the final-form speed off (test parameter finalSpeed 'off': the comparison)
//   kg-phase2        Kaizo Graham, test version: the 0930 file without its two first-form objects
//   kg-cs2026        CopperSoul2026 + QoL CopperSoul seed 424242 + Kaizo Graham final (the real pipeline)
//   kg-preserve      gym (engine) + the 0930 objects written by the adapter directly with register-preserving 12-byte
//                    stubs (exercises a thunk that relocates a conditional branch); not a product build
// Set "sdk" (no DiamondSoul; the CopperSoul QoL patch applied to the clean ROM, then the adapter's output written to
// 0x087C8000 with register-preserving stubs):
//   sdk-qol          the QoL patch only (baseline)
//   sdk-probe        + a probe hook on the sound function 0x080D7910 (counts calls in 0x0203F7E0, then calls the
//                    vanilla function through the thunk: displaced push, shifts, a pc-relative load, cmp)
//   sdk-rotate       + sound_play_rotate.tar (code replace 0x080D7910, symbol list, shared game_uptime): music ids
//                    rotate with the game's uptime
//   sdk-all          + all five SDK tars (two hooks on 0x080D7910, the replacement, two list members)
// Writes <name>.gba and <name>.json. The Kaizo Graham file is read from vendor/diamond/kaizoGraham (or --kaizo <tar>).
// --rom defaults to $AOS_ROM. Keep --out outside the project (the scratchpad).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { safeOutDir } from './enemySpeed-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
const GBA = 0x08000000;
export const PROBE_COUNTER = 0x0203f7e0;
export const REGION = { start: 0x087c8000, endExclusive: 0x087cc000 };
const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

/** The project's modules through Vite (aliases such as @vendor resolve like in the app and the tests). */
export async function loadKaizoProject() {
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
    fuse: await load('/src/engines/fuse/index.ts'),
    qol: await load('/src/engines/qol/index.ts'),
    adapter: await load('/src/engines/diamond/relinkAdapter/index.ts'),
    relinkLoad: await load('/src/engines/fuse/relink/load.ts'),
    elfBuilder: await load('/src/engines/fuse/relink/elf-builder.ts'),
    close: () => server.close(),
  };
}

/** Thumb probe hook: counts calls of _thumb_080D7910 at PROBE_COUNTER, then calls the next in the chain. */
function probeObject(elfBuilder) {
  const hw = [0xb510, 0x4c04, 0x6823, 0x3301, 0x6023, 0xf7ff, 0xfffe, 0xbc10, 0xbc08, 0x4718];
  const code = new Uint8Array(24);
  hw.forEach((h, i) => code.set([h & 255, h >>> 8], i * 2));
  code.set(elfBuilder.le32(PROBE_COUNTER), 20);
  return elfBuilder.buildElf({
    file: 'probe.c',
    sections: [{ name: '.text', data: code, align: 4 }],
    symbols: [{ name: 'sound_probe', value: 1, type: 2, section: '.text' }, { name: '_thumb_080D7910' }],
    relocs: [{ section: '.text', offset: 10, type: 10, symbol: '_thumb_080D7910' }],
    comments: ['hook sound_probe 080D7910'],
  });
}

function writeRom(out, name, bytes, meta) {
  fs.writeFileSync(path.join(out, `${name}.gba`), bytes);
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ name, ...meta }, null, 1));
}

export async function buildKaizoRoms({ rom: romPath, out: outDir, set = 'all', kaizo = null }) {
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const out = safeOutDir(outDir);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const p = await loadKaizoProject();
  const metas = [];
  try {
    const { core, diamond, gym, adapter, elfBuilder } = p;
    const relink = p.relinkLoad;
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM (CRC32 ${identity.crc32Hex})`);
    const kaizoFile = kaizo ?? path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    const kaizoBytes = new Uint8Array(fs.readFileSync(kaizoFile));
    const added = adapter.addRelinkPatchFile({ name: path.basename(kaizoFile), bytes: kaizoBytes }, 'bundled');
    if (!added.ok) throw new Error(added.error);
    const gymOn = (d) => core.setDiamondParam(core.setDiamondModEnabled(d, 'gym', true), 'gym', 'loadout', 'late');
    const kaizoOn = (variant, finalSpeed = '25') =>
      core.setDiamondParam(core.setDiamondParam(core.setDiamondModEnabled(gymOn({ enabled: true }), 'kaizoGraham', true), 'kaizoGraham', 'variant', variant), 'kaizoGraham', 'finalSpeed', finalSpeed);
    const record = (name, bytes, extra) => {
      const meta = { crc32: core.crc32Hex(core.crc32(bytes)), targets: gym.findGymTargets(extra.targetsRom ?? bytes), ...extra, targetsRom: undefined };
      writeRom(out, name, bytes, meta);
      metas.push({ name, ...meta });
    };

    if (set === 'final') {
      for (const [name, settings] of [
        ['kg-final', kaizoOn('final')],
        ['kg-nospeed', kaizoOn('final', 'off')],
      ]) {
        const r = diamond.applyDiamond(rom, settings, { seed: 424242, cleanRom: rom, test: true });
        record(name, r.rom, { spoiler: r.spoiler, writes: r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })), targetsRom: rom });
      }
    }
    if (set === 'graham' || set === 'all') {
      for (const [name, settings] of [
        ['kg-base', gymOn({ enabled: true })],
        ['kg-final', kaizoOn('final')],
        ['kg-nospeed', kaizoOn('final', 'off')],
        ['kg-phase2', kaizoOn('finalPhase2')],
      ]) {
        const r = diamond.applyDiamond(rom, settings, { seed: 424242, cleanRom: rom, test: true });
        record(name, r.rom, { spoiler: r.spoiler, writes: r.writes.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })), targetsRom: rom });
      }
      {
        const fuse = await p.fuse.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
        const qol = p.qol.createQolEngine();
        const s = core.applyCombinedPreset('CopperSoul2026');
        s.fuse.seed = 424242;
        s.palette = 'vanilla';  // every soul preset sets Symphony of the Colors (Masked Dedede’s version) since 2026-11-08; no palette engine here
        s.diamond = kaizoOn('final');
        const r = await core.generateCombined(rom, s, { fuse, qol }, { identity, diamondTest: true });
        record('kg-cs2026', r.rom, { spoiler: r.spoiler.split('\n').filter((l) => /DiamondSoul|Kaizo|Graham|TEST BUILD|Gym/.test(l)), writes: r.diamond?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null });
      }
      {
        const base = diamond.applyDiamond(rom, gymOn({ enabled: true }), { seed: 424242, cleanRom: rom, test: true }).rom;
        const objs = adapter.relinkPatchObjects({ name: path.basename(kaizoFile), bytes: kaizoBytes });
        const res = adapter.linkFixed(objs, { region: REGION, rom: base, defaultStub: 'preserve' });
        const bytes = base.slice();
        for (const w of res.writes) bytes.set(w.bytes, w.addr - GBA);
        record('kg-preserve', bytes, { redirects: res.redirects.map((r) => ({ ...r, site: hex(r.site), target: hex(r.target) })), thunks: res.thunks.map((t) => ({ site: hex(t.site), addr: hex(t.addr), size: t.size })), targetsRom: rom });
      }
    }

    if (set === 'sdk' || set === 'all') {
      const qol = p.qol.createQolEngine();
      const qs = core.applyCombinedPreset('CopperSoul2026').qol;
      const qolRom = qol.patch(rom, qs);
      const site = 0x080d7910 - GBA;
      const qolChangedSite = Buffer.from(qolRom.subarray(site, site + 0x74)).compare(Buffer.from(rom.subarray(site, site + 0x74))) !== 0;
      record('sdk-qol', qolRom, { note: 'CopperSoul QoL only', qolChangedSoundFunction: qolChangedSite, targetsRom: rom });
      const read = (f) => ({ name: path.basename(f), bytes: new Uint8Array(fs.readFileSync(path.join(REPO, f))) });
      const TARS = ['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/${n}.tar`);
      for (const [name, files] of [
        ['sdk-probe', [{ name: 'probe.o', bytes: probeObject(elfBuilder) }]],
        ['sdk-rotate', [read('research/sdk/sound_play_rotate.tar')]],
        ['sdk-all', TARS.map(read)],
      ]) {
        const loaded = relink.loadRelinkFiles(files);
        if (loaded.rejected.length || loaded.lost.length) throw new Error(`${name}: ${JSON.stringify(loaded.rejected)}`);
        const objs = relink.flattenEntries(loaded.entries);
        const res = adapter.linkFixed(objs, { region: REGION, rom: qolRom, defaultStub: 'preserve' });
        const bytes = qolRom.slice();
        for (const w of res.writes) bytes.set(w.bytes, w.addr - GBA);
        record(name, bytes, {
          objects: res.objects,
          log: res.log,
          redirects: res.redirects.map((r) => ({ ...r, site: hex(r.site), target: hex(r.target) })),
          thunks: res.thunks.map((t) => ({ site: hex(t.site), addr: hex(t.addr), size: t.size })),
          symbols: Object.fromEntries([...res.symbols].map(([k, v]) => [k, hex(v)])),
          lists: res.lists.map((l) => ({ name: l.name, addr: hex(l.addr), entries: l.entries.map((e) => hex(e)) })),
          targetsRom: rom,
        });
      }
    }
  } finally {
    await p.close();
  }
  return metas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  buildKaizoRoms({ rom: opt('--rom', process.env.AOS_ROM), out: opt('--out'), set: opt('--set', 'all'), kaizo: opt('--kaizo', null) }).then(
    (r) => {
      for (const m of r) console.log(JSON.stringify({ name: m.name, crc32: m.crc32, spoiler: (m.spoiler ?? []).filter((l) => /Kaizo/.test(l)).map((l) => l.slice(0, 240)), redirects: m.redirects?.length, qolChangedSoundFunction: m.qolChangedSoundFunction }));
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
