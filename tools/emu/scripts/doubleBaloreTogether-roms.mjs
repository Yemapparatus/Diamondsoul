#!/usr/bin/env node
// tools/emu/scripts/doubleBaloreTogether-roms.mjs - builds DiamondSoul TEST BUILD ROMs (DEBUG boss gym on) for the
// "Double Balore (stacked)" smoke test (registry id doubleBaloreTogether), through the project's own TypeScript code
// (juliusTwin-lib.mjs buildRoms).
//
//   node tools/emu/scripts/doubleBaloreTogether-roms.mjs --out <dir> [--rom <clean ROM>] --build <base>[:<config>[:<seed>]] ...
//
//   base    vanilla (clean ROM + DiamondSoul), a combined preset id (CopperSoul2026, fuse:AreaExpert, ...), or ruleset
//           (the combined preset "DiamondSoul": Fuse IronSoul + weaponstat, QoL IronSoul, the DiamondSoul ruleset -
//           every rolled mod of it - with the DEBUG gym (god mode) and this switch added; fusecv's bundled Kaizo Graham
//           file is loaded as ruleset-roms.mjs does)
//   config  modifiers joined by "+" (default "std"): std (defaults: 100 %, stacked, throttle off, the phase-2 capacity
//           rules and the OBJ line budget on), p<N> (second Balore HP %), mirrored / offset (scratch ROM: the retired
//           placements, which the settings no longer offer, written into the option block: mirrored = the build the
//           user play-tested until 2026-10-20, the original at x - 96 and the copy h-flipped at x + 96; offset = the
//           copy at x + 96; both with the anchors and flags the engine wrote then, the bob sync off), nomirror (with
//           mirrored / offset: the copy not flipped), t-off | t-light |
//           t-normal | t-strict (the test throttle), (windy | bouncy | both: the Balore challenge's arena effect, retired
//           on 2026-10-22: no longer buildable), fast (the speed roll's test profile: every regular enemy type faster; since 2026-10-20 the roll
//           never changes a boss, so Balore keeps his speed), x2 (Balore's speed class forced to +100 % in the scratch
//           ROM, class 20 of the 20-frame module: every frame a second update of all his entities; the speed roll on
//           with its test profile unless "all" set it), nolock (scratch ROM: DBTO_SYNC 1, the bob sync only: the
//           stacked build before the lockstep of 2026-10-20, the control for it), lockfists (scratch ROM: DBTO_SYNC 7,
//           the lockstep of 2026-10-20 morning: the copy's hands take the original's random choices, each side's two
//           fists move as one - the "before" of the own fist seeds), noturnlock (scratch ROM: DBTO_SYNC 0x0B, the
//           build without the joint turn: a Balore turns to phase 2 on his own, the control for the mixed-phase
//           graphics), seed<N> (scratch ROM: the copy's fist seed DBTO_FISTSEED = N), all (EVERY
//           DiamondSoul mod at once, diamond-all-lib.mjs allModsSettings with the gym's god mode, Double Balore (second
//           round) off and this switch on), r<N> (scratch ROM only: the option
//           block's room-slot reserve set to N, e.g. r40 = never enough free slots, so every due eye beam waits for the
//           throttle's cap: a test of the cap), lone (scratch ROM: spawn tries 0, so the copy is never spawned and the
//           fight is one vanilla Balore with the same counters: the baseline of the smoke's "rate" plan), nocap
//           (scratch ROM: DBTF_CAPACITY cleared: both phase 2s at the game's rate without the capacity rules, the
//           control that shows the failed spawns), keep<N> / cap<N> / cull<N> / budget<N> (scratch ROM: the option block's
//           DBTO_ROOMKEEP / DBTO_EMBERCAP / DBTO_EMBERCULL / DBTO_EMBERBUDGET set to N), obj0 (scratch ROM: the OBJ line budget
//           off, DBTO_OBJRULES 0: the control that shows the sprites losing scanlines), objr<N> (scratch ROM: DBTO_OBJRULES =
//           N, e.g. objr1 = only the off-view cull), qolfirst (patch order qol-then-fuse), noqol (QoL off),
//           no-<modId> (ruleset base only: that mod of the ruleset off, e.g. no-enemySpeed: which other module costs
//           frames in Balore's room)
//   e.g. vanilla, vanilla:t-off, vanilla:x2, vanilla:all+x2, CopperSoul2026:qolfirst:424242,
//        fuse:AreaExpert:std:4242, fuse:Area:all:4242
// Each build writes <dir>/dbt-<base>-<config>[-<seed>].gba and a .json sidecar. The output directory must be outside
// the project (the scratchpad).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { REPO, buildRoms, hex, parseArgs, readOptions, safeOutDir } from './juliusTwin-lib.mjs';
import { allModsSettings } from './diamond-all-lib.mjs';

export const BALORE_ID = 0x6d;

export function parseBuild(spec) {
  let fields = spec.split(':');
  if (fields[0] === 'fuse') fields = [`fuse:${fields[1]}`, ...fields.slice(2)];
  const [base, config = 'std', seed] = fields;
  const params = {};
  const mods = { doubleBaloreTogether: params };
  const b = { base, seed: seed ? Number(seed) : undefined };
  const parts = config.split('+');
  for (const c of parts) {
    if (c === 'std') continue;
    if (/^p\d+$/.test(c)) params.copyHpPercent = Number(c.slice(1));
    else if (c === 'mirrored' || c === 'offset') b.placement = c;
    else if (c === 'nomirror') b.nomirror = true;
    else if (/^t-(off|light|normal|strict)$/.test(c)) params.throttle = c.slice(2);
    else if (c === 'windy' || c === 'bouncy' || c === 'both') throw new Error(`${c}: the Balore challenge's arena effect is retired since 2026-10-22`);
    else if (c === 'fast') mods.enemySpeed = { profile: 'allplus' };
    else if (c === 'x2') b.baloreSpeedClass = 20; // +100 % (k = 20 of the 20-frame module)
    else if (c === 'nolock') (b.patches ??= []).push({ what: 'sync: bob only (no lockstep)', at: 0x1f, value: 1 });
    else if (c === 'lockfists') (b.patches ??= []).push({ what: 'sync: lockstep, the copy\'s hands mirror the original\'s choices (no own seeds)', at: 0x1f, value: 7 });
    else if (c === 'noturnlock') (b.patches ??= []).push({ what: 'sync: no joint turn', at: 0x1f, value: 0x0b });
    else if (/^seed\d+$/.test(c)) {
      const v = Number(c.slice(4)) >>> 0;
      (b.patches ??= []).push(...[0, 1, 2, 3].map((k) => ({ what: `fist seed byte ${k}`, at: 0x30 + k, value: (v >>> (8 * k)) & 0xff })));
    }
    else if (c === 'all') b.allMods = true;
    else if (/^r\d+$/.test(c)) b.reserve = Number(c.slice(1));
    else if (c === 'lone') (b.patches ??= []).push({ what: 'tries', at: 0x15, value: 0 });
    else if (c === 'nocap') (b.patches ??= []).push({ what: 'capacity off', at: 0x00, and: 0x7f });
    else if (/^keep\d+$/.test(c)) (b.patches ??= []).push({ what: 'roomKeep', at: 0x28, value: Number(c.slice(4)) });
    else if (/^cap\d+$/.test(c)) (b.patches ??= []).push({ what: 'emberCap', at: 0x2a, value: Number(c.slice(3)) });
    else if (/^cull\d+$/.test(c)) (b.patches ??= []).push({ what: 'emberCull', at: 0x2b, value: Number(c.slice(4)) });
    else if (/^budget\d+$/.test(c)) (b.patches ??= []).push({ what: 'emberBudget', at: 0x2c, value: Number(c.slice(6)) });
    else if (c === 'obj0') (b.patches ??= []).push({ what: 'objRules', at: 0x2d, value: 0 });
    else if (/^objr\d+$/.test(c)) (b.patches ??= []).push({ what: 'objRules', at: 0x2d, value: Number(c.slice(4)) });
    else if (c === 'qolfirst') b.order = 'qol-then-fuse';
    else if (c === 'noqol') b.qol = false;
    else if (/^no-[a-zA-Z0-9]+$/.test(c)) (b.off ??= []).push(c.slice(3));
    else throw new Error(`unknown config ${c} in ${spec}`);
  }
  if (base === 'ruleset') {
    // the DiamondSoul ruleset (combined preset "DiamondSoul") with this switch and the gym added: built by
    // buildRulesetTogether (fusecv's Kaizo Graham file must be loaded in the same project instance)
    b.ruleset = true;
  }
  if (b.allMods) {
    // every mod at once (the test combination; the retired second round is never on)
    b.settings = (core) => allModsSettings(core, { test: true });
  }
  if (b.baloreSpeedClass && !b.allMods) mods.enemySpeed ??= { profile: 'allplus' };
  if (b.placement) (b.patches ??= []).unshift(...retiredPlacement(b.placement, !b.nomirror));
  return { ...b, name: `dbt-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`, mods };
}

/**
 * Scratch ROM only: Balore's class byte in the speed module's option block (spd_config + 0x18 + id; 20 = an extra
 * update on 20 of 20 frames, +100 %; 1..20 = k of 20, 0x81.. slower) and the module's enable byte. The project never
 * writes such a ROM.
 */
export function patchBaloreSpeed(file, cls) {
  const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'src/engines/diamond/templates/enemySpeed.json'), 'utf8'));
  const at = 0x087b0000 + parseInt(tpl.symbols.spd_config, 16) - 0x08000000;
  const rom = fs.readFileSync(file);
  const before = rom[at + 0x18 + BALORE_ID];
  rom[at] = 1;
  rom[at + 0x18 + BALORE_ID] = cls;
  fs.writeFileSync(file, rom);
  return { at: hex(0x08000000 + at + 0x18 + BALORE_ID), before, after: cls, crc32: (zlib.crc32(rom) >>> 0).toString(16).padStart(8, '0') };
}

/** Scratch ROM only: one byte of the option block dbt_opts (set to `value`, ANDed with `and` or ORed with `or`). */
export function patchOption(file, { at, value, and, or }) {
  const { addr } = readOptions(file, 'doubleBaloreTogether', 'dbt_opts', 0x34);
  const rom = fs.readFileSync(file);
  const o = addr - 0x08000000 + at;
  const before = rom[o];
  rom[o] = and !== undefined ? before & and : or !== undefined ? before | or : value;
  fs.writeFileSync(file, rom);
  return { at: hex(addr + at), before, after: rom[o], crc32: (zlib.crc32(rom) >>> 0).toString(16).padStart(8, '0') };
}

/**
 * Scratch ROM only: a retired placement written into the option block (the vanilla room's spot, room x 256; the values
 * dbtLayout gives for it): flags (mirror 0x02, moveOrig 0x04), the copy's and the original's x, the four hand anchors,
 * and the bob sync (DBTO_SYNC) off. Each entry is one byte (patchOption).
 */
export function retiredPlacement(placement, mirror) {
  const x = 256;
  const origX = placement === 'mirrored' ? x - 96 : x;
  const copyX = x + 96;
  const anchors = [64, 352, 160, 448]; // origL, origR, copyL, copyR (both retired placements: dbtLayout)
  const out = [];
  const h = (what, at, v) => out.push({ what: `${what} lo`, at, value: v & 0xff }, { what: `${what} hi`, at: at + 1, value: (v >> 8) & 0xff });
  out.push({ what: 'flags: mirror / moveOrig', at: 0x00, and: ~0x06 & 0xff }, { what: 'flags: mirror / moveOrig', at: 0x00, or: (mirror ? 0x02 : 0) | (placement === 'mirrored' ? 0x04 : 0) });
  h('copyX', 0x02, copyX);
  h('origX', 0x06, origX);
  anchors.forEach((v, i) => h(`anchor ${i}`, 0x0c + i * 2, v));
  out.push({ what: 'sync', at: 0x1f, value: 0 });
  return out;
}

/** Scratch ROM only: the option block's room-slot reserve (dbt_opts + 0x14, DBTO_RESERVE). */
export function patchReserve(file, reserve) {
  return patchOption(file, { at: 0x14, value: reserve });
}

/**
 * The DiamondSoul ruleset ROM (combined preset "DiamondSoul", seed b.seed or 424242) as a test build: the ruleset's
 * DiamondSoul settings plus the DEBUG gym (god mode) and Double Balore (stacked) with b.mods' parameters, through
 * generateCombined with fusecv's bundled Kaizo Graham file loaded (as ruleset-roms.mjs). -> the same sidecar as buildRoms.
 */
export async function buildRulesetTogether({ rom: romPath = process.env.AOS_ROM, out, builds }) {
  if (!romPath || !fs.existsSync(romPath)) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const dir = safeOutDir(out);
  const rom = new Uint8Array(fs.readFileSync(romPath));
  const { createServer } = await import('vite');
  const server = await createServer({
    root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'error', appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (m) => server.ssrLoadModule(m);
  const metas = [];
  try {
    const core = await load('/src/core/index.ts');
    const diamond = await load('/src/engines/diamond/index.ts');
    const gym = await load('/src/engines/diamond/mods/gym.ts');
    const adapter = await load('/src/engines/diamond/relinkAdapter/index.ts');
    const identity = core.identifyRom(rom);
    if (!identity.isCleanUsa) throw new Error(`${romPath} is not the clean USA ROM`);
    const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    if (!added.ok) throw new Error(added.error);
    const fuse = await (await load('/src/engines/fuse/index.ts')).createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = (await load('/src/engines/qol/index.ts')).createQolEngine();
    for (const b of builds) {
      const seed = b.seed ?? 424242;
      const s = core.applyCombinedPreset('DiamondSoul');
      s.fuse.seed = seed;
      s.palette = 'vanilla'; // the preset sets Symphony of the Colors (2026-10-22); no palette engine here
      let d = core.setDiamondParam(core.setDiamondModEnabled(s.diamond, 'gym', true), 'gym', 'god', true);
      for (const [id, params] of Object.entries(b.mods ?? {})) {
        d = core.setDiamondModEnabled(d, id, true);
        for (const [k, v] of Object.entries(params ?? {})) d = core.setDiamondParam(d, id, k, v);
      }
      // no-<mod>: that ruleset mod off (a lag comparison: which other module costs frames in Balore's room)
      for (const id of b.off ?? []) d = core.setDiamondModEnabled(d, id, false);
      let res = null;
      const layer = { apply: (r, st, ctx) => (res = diamond.diamondLayer.apply(r, st, ctx)) };
      const r = await core.generateCombined(rom, { ...s, diamond: d }, { fuse, qol, diamond: layer }, { identity, diamondTest: true });
      const file = path.join(dir, `${b.name}.gba`);
      fs.writeFileSync(file, r.rom);
      const meta = {
        name: b.name, base: 'ruleset', seed, file, crc32: core.crc32Hex(core.crc32(r.rom)), mods: b.mods, targets: gym.findGymTargets(r.rom),
        spoiler: r.spoiler.split('\n').filter((l) => /DiamondSoul|Julius|Headhunter|Balore|Gym|TEST BUILD|markers|Not in effect|Preset/.test(l)),
        warnings: r.warnings ?? [], writes: res?.writes?.map((w) => ({ start: hex(w.start), end: hex(w.endExclusive), owner: w.owner })) ?? null,
        active: core.activeDiamondMods(core.normalizeDiamondSettings(d)),
      };
      fs.writeFileSync(path.join(dir, `${b.name}.json`), JSON.stringify(meta, null, 1));
      metas.push(meta);
    }
  } finally {
    await server.close();
  }
  return metas;
}

export async function buildTogetherRoms({ rom, out, specs }) {
  const builds = specs.map(parseBuild);
  const metas = [
    ...(builds.some((b) => !b.ruleset) ? await buildRoms({ rom, out, builds: builds.filter((b) => !b.ruleset) }) : []),
    ...(builds.some((b) => b.ruleset) ? await buildRulesetTogether({ rom, out, builds: builds.filter((b) => b.ruleset) }) : []),
  ];
  for (const m of metas) {
    const b = builds.find((x) => x.name === m.name);
    if (!b?.baloreSpeedClass && b?.reserve == null && !b?.patches) continue;
    if (b.baloreSpeedClass) m.crc32 = (m.speedPatch = patchBaloreSpeed(m.file, b.baloreSpeedClass)).crc32;
    if (b.reserve != null) m.crc32 = (m.reservePatch = patchReserve(m.file, b.reserve)).crc32;
    for (const p of b.patches ?? []) {
      const r = { what: p.what, ...patchOption(m.file, p) };
      (m.optionPatches ??= []).push(r);
      m.crc32 = r.crc32;
    }
    fs.writeFileSync(m.file.replace(/\.gba$/, '.json'), JSON.stringify(m, null, 1));
  }
  return metas;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const builds = [].concat(args.build ?? []);
  if (!args.out || !builds.length) {
    console.error('usage: doubleBaloreTogether-roms.mjs --out <dir> --build <base>[:<config>[:<seed>]] ...');
    process.exitCode = 1;
  } else {
    buildTogetherRoms({ rom: args.rom, out: args.out, specs: builds }).then(
      (r) => {
        for (const m of r) console.log(JSON.stringify({ name: m.name, file: m.file, crc32: m.crc32, speedPatch: m.speedPatch, balore: m.targets.find((t) => t.id === 'balore'), spoiler: m.spoiler.filter((l) => /Balore/.test(l)), warnings: m.warnings }));
      },
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
