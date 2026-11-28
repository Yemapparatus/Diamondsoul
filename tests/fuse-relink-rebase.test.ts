// The Scala-compatible RelinkRebaseConfig wrapper the adapter builds around the relinker's convert().
// Without a ROM: behaviour against Fuse's own classes (ShiftRebaseConfig, QC's exception).
// With AOS_ROM: an identity converter through the relink path produces the non-relink output, and the
// adapter composed with the relinker port equals the original UI relink path.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateFuse, prepareFuseBundle } from '../src/engines/fuse/bundle';
import { createFuseEngine, normalizeFuseRom, type FuseCoreEngine, type FuseRelinkFn } from '../src/engines/fuse/index';
import { bindFuseScope, type FuseRebase, type FuseScope } from '../src/engines/fuse/scope';
import type { FuseSettings, NamedFile } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const sha1 = (b: Uint8Array | string): string => createHash('sha1').update(b).digest('hex');

type ClassOf = { $classData?: { name: string } };
const classOf = (o: unknown): string | undefined => (o as ClassOf).$classData?.name;

// Addresses used by Fuse tweaks (MimicLagFix 0x08099024/0x08099044, ShiftRebaseConfig bounds, free space).
const SAMPLE_ADDRS = [0x080000c0, 0x08099024, 0x08099044, 0x080e0334, 0x086511e7, 0x086511e8, 0x08651200, 0x08700000, 0x087ac000, 0x080041a4, 0, -1];

describe('relink rebase wrapper vs Fuse classes (no ROM)', () => {
  let S: FuseScope;
  beforeAll(() => {
    S = bindFuseScope(instantiateFuse(prepareFuseBundle(bundleText)));
  });

  it('has the original classes: RelinkRebaseConfig around a ReplaceLink$$anon$1 converter', () => {
    const rebase = S.relinkRebase((a) => a);
    expect(classOf(rebase)).toBe('aosrando.util.RelinkRebaseConfig');
    expect(classOf(rebase.Xn())).toBe('armthumb.elf32.ReplaceLink$$anon$1');
    expect(classOf(S.defaultRebase())).toBe('aosrando.util.ShiftRebaseConfig');
  });

  it('identity converter answers exactly like the default ShiftRebaseConfig (w, wB, Xn().Yc, Xn().$A)', () => {
    const relink = S.relinkRebase((a) => a);
    const shift = S.defaultRebase();
    const opt = (o: { e(): boolean; A(): number }) => (o.e() ? null : o.A());
    for (const a of SAMPLE_ADDRS) {
      expect(relink.w(a)).toBe(shift.w(a));
      expect(opt(relink.wB(a))).toBe(opt(shift.wB(a)));
      expect(relink.Xn().Yc(a)).toBe(shift.Xn().Yc(a));
      expect(opt(relink.Xn().$A(a))).toBe(opt(shift.Xn().$A(a)));
      expect(classOf(relink.wB(a))).toBe(classOf(shift.wB(a))); // scala.Some
    }
  });

  it('maps through convert() and reports unmapped addresses like ReplaceLink (None / RuntimeException)', () => {
    const DELETED = 0x08099024;
    const rebase: FuseRebase = S.relinkRebase((a) => (a === DELETED ? undefined : a < 0x086511e8 ? a + 0x100 : a + 0x40));
    expect(rebase.w(0x08000100)).toBe(0x08000200);
    expect(rebase.w(0x08700000)).toBe(0x08700040);
    expect(rebase.wB(DELETED).e()).toBe(true);
    expect(classOf(rebase.wB(DELETED))).toBe('scala.None$');
    expect(rebase.wB(0x08099044).A()).toBe(0x08099144);
    // The original converter's failure, produced by Fuse's own QC() on an empty mapping tree (root Ic, ordering dd).
    let original: unknown;
    try {
      (S.R('QC') as (n: unknown, addr: number, tree: unknown) => number)(S.R('ZC()'), DELETED, { Ic: null, dd: null });
    } catch (e) {
      original = e;
    }
    let ours: unknown;
    try {
      rebase.w(DELETED);
    } catch (e) {
      ours = e;
    }
    expect(classOf(original)).toBe('java.lang.RuntimeException');
    expect(classOf(ours)).toBe(classOf(original));
    expect((ours as { wu: string }).wu).toBe((original as { wu: string }).wu);
    expect((ours as { wu: string }).wu).toBe('Converter cannot find address 8099024');
    expect(() => rebase.Xn().Yc(DELETED)).toThrow();
  });
});

describe.skipIf(!ROM_PATH)('relink path with an identity converter equals the plain path (AOS_ROM)', () => {
  let engine: FuseCoreEngine;
  let rom: Uint8Array;
  const calls: Array<{ size: number; objects: NamedFile[] }> = [];
  const identityRelink: FuseRelinkFn = async (r, objects) => {
    calls.push({ size: r.length, objects });
    return { rom: r, convert: (a) => a, log: ['identity relink (test)'] };
  };
  const dummy: NamedFile[] = [{ name: 'dummy.o', bytes: new Uint8Array([1, 2, 3]) }];

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
    engine = await createFuseEngine({ bundleText, relink: identityRelink });
  });

  const configs: FuseSettings[] = [
    { seed: 0, options: {} },
    { seed: 4242, options: { panther: 'Vanilla', backdash: 'true', area: 'AreaRandom', boss: 'Dead-endShuffle', enemy: 'RandomPM20', enemystat: 'Random', weaponstat: 'RandomExcludeStarter', weight: '0', startweap: 'RandLowMid', startarm: 'RandMid', levelexp: 'BossLevels6', majctr: 'true', chaos: 'Spiral', dropOnce: 'true', hidePickups: 'true' } },
    { seed: 1, options: { chaos: 'Double', area: 'DoorRandom', grahm: 'SoulBossObjectives' } },
    { seed: -1, options: { obfPickups: 'true', soulGuaren: 'true', palette: 'Harsh', music: 'RandomHV' } },
  ];

  for (const settings of configs) {
    it(`seed ${settings.seed} ${JSON.stringify(settings.options).slice(0, 60)}`, async () => {
      const plain = await engine.generate({ rom, settings });
      const before = calls.length;
      const relinked = await engine.generate({ rom, settings, patches: { mode: 'relink', objects: dummy } });
      expect(calls.length).toBe(before + 1);
      expect(calls[calls.length - 1].size).toBe(0x800000);
      expect(calls[calls.length - 1].objects).toBe(dummy);
      expect(relinked.spoiler).toEqual(['identity relink (test)', ...plain.spoiler]);
      expect(sha1(relinked.rom)).toBe(sha1(plain.rom));
    });
  }

  it('an empty relink object list keeps the default rebase and never calls the relinker (pretty/fuse.js 6958)', async () => {
    const before = calls.length;
    const a = await engine.generate({ rom, settings: { seed: 3, options: {} }, patches: { mode: 'relink', objects: [] } });
    const b = await engine.generate({ rom, settings: { seed: 3, options: {} } });
    expect(calls.length).toBe(before);
    expect(sha1(a.rom)).toBe(sha1(b.rom));
  });

  it('a converter without 0x08099024 makes MimicLagFix skip itself (wB -> None), nothing else changes but the name-entry hash table', async () => {
    const skipMimic: FuseRelinkFn = async (r) => ({ rom: r, convert: (a) => (a === 0x08099024 ? undefined : a), log: [] });
    const e2 = await createFuseEngine({ bundleText, relink: skipMimic });
    const settings = { seed: 9, options: {} };
    const plain = await e2.generate({ rom, settings });
    const skipped = await e2.generate({ rom, settings, patches: { mode: 'relink', objects: dummy } });
    const clean = normalizeFuseRom(rom);
    const diffs: number[] = [];
    for (let i = 0; i < plain.rom.length; i++) if (plain.rom[i] !== skipped.rom[i]) diffs.push(i);
    // MimicLagFix's branch at 0x08099024 is absent ...
    expect(diffs.filter((i) => i < 0x700000)).toEqual([0x99024, 0x99025].filter((i) => plain.rom[i] !== clean[i]));
    expect([skipped.rom[0x99024], skipped.rom[0x99025]]).toEqual([clean[0x99024], clean[0x99025]]);
    // ... and ChecksumDisplay's 12 (x, y) pairs (0x08701400-0x0870142F) follow the different output hash.
    for (const i of diffs.filter((i) => i >= 0x700000)) expect(i >= 0x701400 && i < 0x701430).toBe(true);
    expect(skipped.spoiler).toEqual(plain.spoiler);
  });
});

describe.skipIf(!ROM_PATH)('relinker flags honoured by the adapter (AOS_ROM)', () => {
  it('relinked: false keeps the default rebase and the unrelinked ROM, and relinker warnings are passed on', async () => {
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
    const notRelinked: FuseRelinkFn = async () => ({ rom: new Uint8Array(16), convert: () => undefined, log: ['load error line'], relinked: false, warnings: ['nothing relinked'] });
    const e = await createFuseEngine({ bundleText, relink: notRelinked });
    const settings = { seed: 2, options: {} };
    const plain = await e.generate({ rom, settings });
    const res = await e.generate({ rom, settings, patches: { mode: 'relink', objects: [{ name: 'broken.o', bytes: new Uint8Array(4) }] } });
    expect(sha1(res.rom)).toBe(sha1(plain.rom));
    expect(res.spoiler).toEqual(['load error line', ...plain.spoiler]);
    expect(res.warnings).toContain('nothing relinked');
  });
});

// Composition with the relinker port (src/engines/fuse/relink, separate work package) against the ORIGINAL
// UI path (tools/re/fuse-headless.js engine 'ui': unmodified bundle, real Patches view, real ReplaceLink).
describe.skipIf(!ROM_PATH)('adapter + relinker port == original UI relink path (AOS_ROM)', () => {
  // through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE)
  const fh = createRequire(import.meta.url)(path.join(ROOT, 'tools/re/cache/fuse-headless.cjs')) as {
    generate(o: unknown): Promise<{ rom: Uint8Array; filename: string; log: { generationConsole: string[] } }>;
  };
  const sdk = (n: string): NamedFile => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n.endsWith('.o') ? 'obj' : '', n))) });
  const cases: Array<{ files: string[]; seed: number; query: string; options: Record<string, string> }> = [
    { files: ['game_uptime.o', 'sound_hook_t1.tar'], seed: 0, query: 'seed=0', options: {} },
    { files: ['sound_filter_hit.tar', 'sound_grunt_heal.tar', 'sound_hook_t2.tar'], seed: 4242, query: 'seed=4242&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20', options: { area: 'AreaRandom', boss: 'Dead-endShuffle', enemy: 'RandomPM20' } },
    // chaos=Double writes at rebased 0x08651200, inside the relinker's appended data (docs/re/fuse-patches.md §6.6).
    { files: ['sound_play_rotate.tar', 'sound_hook_t1.tar'], seed: -77, query: 'seed=-77&chaos=Double&majctr=true&obfPickups=true', options: { chaos: 'Double', majctr: 'true', obfPickups: 'true' } },
  ];
  for (const c of cases) {
    it(`${c.files.join(' + ')} seed ${c.seed}`, async () => {
      const mod = (await import('../src/engines/fuse/relink/index')) as { relink: FuseRelinkFn };
      const rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
      const engine = await createFuseEngine({ bundleText, relink: mod.relink });
      const objects = c.files.map(sdk);
      const ours = await engine.generate({ rom, settings: { seed: c.seed, options: c.options }, patches: { mode: 'relink', objects } });
      const ref = await fh.generate({ rom, query: c.query, engine: 'ui', userPatches: objects.map((f) => ({ name: f.name, data: f.bytes })) });
      expect(ours.filename).toBe(ref.filename);
      expect(ours.spoiler).toEqual(ref.log.generationConsole);
      expect(ours.rom.length).toBe(ref.rom.length);
      expect(sha1(ours.rom)).toBe(sha1(ref.rom));
      // Small appends stay below every Fuse slot but DoubleChaos's (docs/RELINK.md "Latent bug").
      const overlap = ours.warnings.filter((w) => w.startsWith('Relink data ends at'));
      expect(overlap.length).toBe(c.options.chaos === 'Double' ? 1 : 0);
      if (c.options.chaos === 'Double') expect(overlap[0]).toContain('Double Chaos');
    });
  }
});

// Inputs the verifiers found to differ (FUSE-RELINK-TAR-OVERFLOW, FUSE-RELINK-SPOILER-LOAD-LINES) and the free-space
// overlap warning (FUSE-RELINK-OVERLAP-WARNING-INCOMPLETE), adapter + relinker port vs the ORIGINAL page (engine 'ui',
// files uploaded in the real Patches view, preset picked in the real dropdown).
describe.skipIf(!ROM_PATH)('relink edge cases: adapter + relinker port == original UI (AOS_ROM)', () => {
  const fh = createRequire(import.meta.url)(path.join(ROOT, 'tools/re/cache/fuse-headless.cjs')) as {
    generate(o: unknown): Promise<{ rom: Uint8Array; filename: string; log: { generationConsole: string[]; patches: { listed: string[]; consoleDuringLoad: string[] } } }>;
  };
  const sdkObj = (n: string): Uint8Array => new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk/obj', n)));
  const sdkTar = (n: string): NamedFile => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk', n))) });
  let rom: Uint8Array;
  let engine: FuseCoreEngine;
  let relinkMod: typeof import('../src/engines/fuse/relink/index');
  let elfBuilder: typeof import('../src/engines/fuse/relink/elf-builder');
  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH as string));
    relinkMod = await import('../src/engines/fuse/relink/index');
    elfBuilder = await import('../src/engines/fuse/relink/elf-builder');
    engine = await createFuseEngine({ bundleText, relink: relinkMod.relink });
  });

  async function both(preset: string, seed: number, objects: NamedFile[]) {
    const p = engine.describe().presets.find((x) => x.name === preset);
    expect(p, `preset ${preset}`).toBeTruthy();
    const ours = await engine.generate({ rom, settings: { seed, options: p!.options }, patches: { mode: 'relink', objects } });
    const ref = await fh.generate({ rom, preset, seed, engine: 'ui', userPatches: objects.map((f) => ({ name: f.name, data: f.bytes })) });
    expect(ours.filename).toBe(ref.filename);
    expect(ours.spoiler, 'spoiler = console of the Randomize click').toEqual(ref.log.generationConsole);
    expect(ours.rom.length).toBe(ref.rom.length);
    expect(sha1(ours.rom), 'output ROM').toBe(sha1(ref.rom));
    // What the page printed when the files were added is reported as warnings, not in the spoiler.
    for (const line of ref.log.patches.consoleDuringLoad) expect(ours.warnings.some((w) => w.includes(line)), `warning for "${line}"`).toBe(true);
    return { ours, ref };
  }

  it('tar whose member size overflows int32: rejected like the original (Normal, seed -1698642304)', async () => {
    const bad: NamedFile = { name: 'ovf.tar', bytes: elfBuilder.buildTar([{ name: 'a.o', data: sdkObj('game_uptime.o'), sizeField: '17777777777\0' }]) };
    const { ref } = await both('Normal', -1698642304, [bad]);
    expect(ref.log.patches.consoleDuringLoad).toEqual(['Invalid entry size']);
    expect(ref.log.patches.listed).toEqual([]);
  }, 600_000);

  it('tar with an overflowing 2nd member next to sound_hook_t2.tar: only the bad archive is skipped (CopperSoul2026, seed 31337)', async () => {
    const bad: NamedFile = {
      name: 'ovf2.tar',
      bytes: elfBuilder.buildTar([{ name: 'sound_hook_t2.o', data: sdkObj('sound_hook_t2.o') }, { name: 'a.o', data: sdkObj('game_uptime.o'), sizeField: '17777777777\0' }]),
    };
    const { ref } = await both('CopperSoul2026', 31337, [bad, sdkTar('sound_hook_t2.tar')]);
    expect(ref.log.patches.consoleDuringLoad).toEqual(['Invalid entry size']);
  }, 600_000);

  for (const preset of ['Normal', 'CopperSoul2026']) {
    it(`a rejected file's load line is not part of the spoiler (truncated game_uptime.o + sound_hook_t2.tar, ${preset})`, async () => {
      const truncated: NamedFile = { name: 'game_uptime.o', bytes: sdkObj('game_uptime.o').slice(0, 20) };
      const { ours, ref } = await both(preset, 777, [truncated, sdkTar('sound_hook_t2.tar')]);
      expect(ref.log.patches.consoleDuringLoad).toEqual(['Invalid Object Size: game_uptime.o']);
      expect(ours.spoiler).not.toContain('Invalid Object Size: game_uptime.o');
    }, 600_000);
  }

  // Normal: only the always-written slots (the verifier's list for this case). CopperSoul2026: option-gated slots too,
  // starting with CharInitHook at 0x08700C00 (startshop/startacc/...), below the first always-written one.
  const overlapCases: Array<{ preset: string; check(listed: string[]): void }> = [
    {
      preset: 'Normal',
      check: (listed) =>
        // ChecksumDisplay, WoodenDoorFailsafe, BuerBaelFix, BonePillarFix, MinotaurFix, FlameSpawnFix, GraphicsAllocFixes,
        // TempHitboxFix, then NemesisFix and the Disc Armor fix's helper (0x0870F064-0x0870F07F, new in 20260913) in the
        // allocator (docs/re/fuse-patches.md §3, 4.1).
        expect(listed).toEqual(['0x08701400-0x08701483', '0x0870AC00-0x0870AC57', '0x0870AE00-0x0870AEC3', '0x0870B200-0x0870B217', '0x0870B400-0x0870B42B', '0x0870B600-0x0870B6DB', '0x0870B800-0x0870CBBB', '0x0870DC00-0x0870DC67', '0x0870F000-0x0870F07F']),
    },
    {
      preset: 'CopperSoul2026',
      check: (listed) => {
        expect(listed[0]).toBe('0x08700C00-0x08700C1B');
        expect(listed).toContain('0x08701400-0x08701483');
        expect(listed.length).toBeGreaterThan(9);
      },
    },
  ];
  for (const oc of overlapCases) it(`appended data reaching Fuse's free space: identical bytes, and the overwrite is reported (${oc.preset}, seed 5)`, async () => {
    // ~1.68 MiB of .rodata appended from 0x086511E8: past ChecksumDisplay (0x08701400) and the vanilla fixes, below 8 MiB.
    let x = 0x2545f491;
    const blob = new Uint8Array(0x1ae000).map(() => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return x & 0xff;
    });
    const big: NamedFile = { name: 'big.o', bytes: elfBuilder.buildElf({ file: 'big.c', sections: [{ name: '.rodata.big', data: blob, align: 4 }], symbols: [{ name: 'big_tbl', section: '.rodata.big' }] }) };
    const { ours, ref } = await both(oc.preset, 5, [big]);
    const r = await relinkMod.relink(normalizeFuseRom(rom), [big]);
    expect(r.imageEnd! > 0x08701484).toBe(true);
    // What the ORIGINAL page's output changed in the relinked data that lies in Fuse's (rebased) free space; runs
    // separated by up to 16 equal bytes count as one block (Fuse wrote some bytes with the value already there).
    const hex = (a: number): string => '0x' + (a >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const end = r.imageEnd! - 0x08000000;
    const ranges: Array<[number, number]> = [];
    for (let i = r.convert(0x08651200)! - 0x08000000; i < end; i++) {
      if (ref.rom[i] === r.rom[i]) continue;
      const s = i;
      while (i < end && ref.rom[i] !== r.rom[i]) i++;
      const last = ranges[ranges.length - 1];
      if (last && s - last[1] <= 16) last[1] = i;
      else ranges.push([s, i]);
    }
    const listed = ranges.map(([s, e]) => `${hex(0x08000000 + s)}-${hex(0x08000000 + e - 1)}`);
    oc.check(listed);
    const bytes = ranges.reduce((n, [s, e]) => n + e - s, 0);
    const overlap = ours.warnings.filter((w) => w.startsWith('Relink data ends at'));
    expect(overlap.length, 'one overlap warning').toBe(1);
    expect(overlap[0]).toContain(`Relink data ends at ${hex(r.imageEnd!)}, past the start of Fuse's free space (${hex(r.convert(0x08651200)!)})`);
    expect(overlap[0]).toContain(`overwrite ${ranges.length} ranges of it (${bytes} bytes): ${listed.slice(0, 6).join(', ')} and ${ranges.length - 6} more.`);
    expect(overlap[0]).not.toContain('Double Chaos');
  }, 600_000);
});
