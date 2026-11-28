// generateCombined: plumbing with fake engines (no ROM), then byte-exactness on the real ROM with STAND-IN engines
// that wrap the ORIGINAL tools (tools/re/fuse-headless.js engine 'direct', tools/re/qol-headless.js), compared with
// the originals composed by hand (their own preset code), tools/re/combo-oracle.js and docs/re/golden/qol.json.
// The integration step can swap the stand-ins for src/engines/fuse and src/engines/qol.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { Bytes, CombinedSettings, DiamondLayer, FuseEngine, FuseGenerateRequest, QolEngine, QolSettings } from '../src/engines/types';
import {
  FUSE_VERSION,
  combinedPreset,
  expectedOutputName,
  generateCombined,
  CombinedPipelineError,
  fuseChecksum,
  encodeShareUrl,
  QOL_FLAG_ORDER,
  CLEAN_USA_FUSE_CHECKSUM,
  hex32,
  identifyRom,
} from '../src/core';
import { memoIdentity } from './helpers/rom-identity';
import { FULL, SIZES, itIn } from './tier';
import { plainPreset } from './helpers/plain-preset';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));

// ---------------------------------------------------------------------------------------------------------
// fake engines: deterministic byte edits that reveal the call order
// ---------------------------------------------------------------------------------------------------------
interface Calls {
  log: string[];
}
function fakeFuse(calls: Calls): FuseEngine {
  return {
    version: FUSE_VERSION,
    bundleSha256: 'f'.repeat(64),
    checksum: (rom) => fuseChecksum(rom),
    async generate(req: FuseGenerateRequest) {
      calls.log.push(`fuse(${req.rom[0]},${req.rom[1]},${req.patches?.mode ?? 'none'})`);
      const out = req.rom.slice();
      out[0] = (out[0]! + 10) & 255;
      const sum = fuseChecksum(req.rom);
      const warnings = ['Fuse option foo: unknown value'];
      if (sum !== CLEAN_USA_FUSE_CHECKSUM) warnings.push(`Fuse checksum mismatch: input ${hex32(sum)}, clean USA ROM 0x8EC1D811 (the original page only warns)`);
      return { rom: out, filename: `aosrand_${req.settings.seed}.gba`, spoiler: [`Seed: ${req.settings.seed}`, 'Placed X at Y'], warnings };
    },
  };
}
function fakeQol(calls: Calls): QolEngine {
  return {
    patch(rom: Bytes) {
      calls.log.push(`qol(${rom[0]},${rom[1]})`);
      const out = rom.slice();
      out[1] = (out[1]! + 1) & 255;
      return out;
    },
  };
}

describe('generateCombined plumbing (fake engines)', () => {
  const rom = new Uint8Array(64);

  it('QoL then Fuse (default)', async () => {
    const calls: Calls = { log: [] };
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 77;
    expect(s.order).toBe('qol-then-fuse');
    const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) }, { baseUrl: 'https://example.test/' });
    expect(calls.log).toEqual(['qol(0,0)', 'fuse(0,1,none)']);
    expect([r.rom[0], r.rom[1]]).toEqual([10, 1]);
    expect(r.filename).toBe('aosrand_77_(csqol).gba');
    expect(rom.every((b) => b === 0)).toBe(true); // input untouched
    // Fuse's checksum warning is dropped (expected with QoL first; identifyRom reports a non-clean input); others are kept.
    expect(r.warnings.some((w) => w.startsWith('Fuse checksum mismatch'))).toBe(false);
    expect(r.warnings).toContain('Fuse option foo: unknown value');
    expect(r.warnings.some((w) => w.includes('not the clean Castlevania'))).toBe(true);
    const lines = r.spoiler.split('\n');
    expect(lines).toContain('Seed: 77');
    expect(lines).toContain('Preset: CopperSoul 2026');
    expect(lines).toContain('Patch order: QoL patch, then Fuse randomizer');
    expect(lines).toContain(`Share link: ${encodeShareUrl(s, 'https://example.test/')}`);
    expect(lines).toContain(`Fuse randomizer: version ${FUSE_VERSION}, bundle sha256 ` + 'f'.repeat(64));
    const log = lines.indexOf('---- Fuse randomizer log ----');
    expect(lines.slice(log + 1, log + 3)).toEqual(['Seed: 77', 'Placed X at Y']);
  });

  it('uses a precomputed ROM identity of the same size instead of hashing the input again (opts.identity)', async () => {
    const s = plainPreset('CopperSoul2026');
    const own = identifyRom(rom);
    const given = { ...own, crc32Hex: 'feedbeef', warnings: ['given identity'] };
    const r = await generateCombined(rom, s, { fuse: fakeFuse({ log: [] }), qol: fakeQol({ log: [] }) }, { identity: given });
    expect(r.spoiler).toContain('Input ROM: CRC32 feedbeef,');
    expect(r.warnings).toContain('given identity');
    // An identity of another size is not this ROM's: it is ignored and the input is identified as usual.
    const other = await generateCombined(rom, s, { fuse: fakeFuse({ log: [] }), qol: fakeQol({ log: [] }) }, { identity: { ...given, size: rom.length + 1 } });
    expect(other.spoiler).toContain(`Input ROM: CRC32 ${own.crc32Hex},`);
    expect(other.warnings).not.toContain('given identity');
    const plain = await generateCombined(rom, s, { fuse: fakeFuse({ log: [] }), qol: fakeQol({ log: [] }) });
    expect(Buffer.from(r.rom).equals(Buffer.from(plain.rom))).toBe(true);
  });

  it('Fuse then QoL', async () => {
    const calls: Calls = { log: [] };
    const s = plainPreset('IronSoul');
    s.order = 'fuse-then-qol';
    const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
    expect(calls.log).toEqual(['fuse(0,0,none)', 'qol(10,0)']);
    expect([r.rom[0], r.rom[1]]).toEqual([10, 1]);
    expect(r.filename).toBe('aosrand_0_(csqol).gba');
    expect(r.warnings.some((w) => w.startsWith('Fuse checksum mismatch'))).toBe(false);
    expect(r.spoiler).toContain('Patch order: Fuse randomizer, then QoL patch');
  });

  it('QoL off: Fuse only, Fuse file name, order ignored', async () => {
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const calls: Calls = { log: [] };
      const s = { ...plainPreset('fuse:Area'), order };
      s.fuse.seed = -5;
      const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
      expect(calls.log).toEqual(['fuse(0,0,none)']);
      expect(r.filename).toBe('aosrand_-5.gba');
      expect(r.spoiler).toContain('CopperSoul QoL: not applied');
      expect(r.spoiler).toContain('Preset: Fuse: Area');
    }
  });

  it('blocks QoL + relink objects with a clear error, allows each alone', async () => {
    const calls: Calls = { log: [] };
    const s = plainPreset('CopperSoul2026');
    s.patches = { mode: 'relink', objects: [{ name: 'x.o', bytes: new Uint8Array(4) }] };
    await expect(generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) })).rejects.toMatchObject({ code: 'QOL_WITH_RELINK' });
    await expect(generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) })).rejects.toBeInstanceOf(CombinedPipelineError);
    expect(calls.log).toEqual([]);
    const noQol = { ...s, qol: null };
    await generateCombined(rom, noQol, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
    expect(calls.log).toEqual(['fuse(0,0,relink)']);
    const empty = { ...s, patches: { mode: 'relink' as const, objects: [] } };
    await expect(generateCombined(rom, empty, { fuse: fakeFuse(calls), qol: fakeQol(calls) })).resolves.toBeTruthy();
  });

  it('IPS patches pass through to Fuse and are listed in the spoiler', async () => {
    const calls: Calls = { log: [] };
    const s = plainPreset('CopperSoul2026');
    s.patches = { mode: 'ips', before: [{ name: 'a.ips', bytes: new Uint8Array(1) }], after: [] };
    const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
    expect(calls.log).toEqual(['qol(0,0)', 'fuse(0,1,ips)']);
    expect(r.spoiler).toContain('External patches: IPS before randomizing: a.ips; IPS after randomizing: none');
  });

  it('DiamondSoul layer runs last; on with no mod switched on, nothing is loaded and nothing warns', async () => {
    const calls: Calls = { log: [] };
    const diamond: DiamondLayer = {
      apply(r, st, ctx) {
        calls.log.push(`diamond(${r[0]},${r[1]},${st.enabled},${ctx.seed})`);
        return r;
      },
    };
    const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), diamond: { enabled: true } };
    s.fuse.seed = 3;
    await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls), diamond });
    expect(calls.log).toEqual(['qol(0,0)', 'fuse(0,1,none)', 'diamond(10,1,true,3)']);
    const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
    // no injected layer and no mod on: the normal state right after switching DiamondSoul on (review finding DS-BYTES-3)
    expect(r.warnings.some((w) => w.includes('DiamondSoul layer was requested'))).toBe(false);
    expect(r.spoiler.split('\n')).toContain('DiamondSoul layer: on, nothing written (no mod is switched on)');
  });

  it('adds compatibility warnings and rejects bad seeds', async () => {
    const calls: Calls = { log: [] };
    const s = plainPreset('IronSoul');
    s.fuse.options.weaponstat = 'Random';
    s.order = 'fuse-then-qol'; // with QoL first (the default) the "[X]" marks are kept, so there is no warning
    const r = await generateCombined(rom, s, { fuse: fakeFuse(calls), qol: fakeQol(calls) });
    expect(r.warnings.some((w) => w.startsWith('Compatibility:') && w.includes('[X]'))).toBe(true);
    expect(r.spoiler.split('\n')).toContain('Preset: Custom settings');
    const bad = plainPreset('IronSoul');
    bad.fuse.seed = 1.5;
    await expect(generateCombined(rom, bad, { fuse: fakeFuse(calls), qol: fakeQol(calls) })).rejects.toMatchObject({ code: 'BAD_SEED' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// real ROM: stand-in engines around the original tools
// ---------------------------------------------------------------------------------------------------------
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

describe.skipIf(!HAVE_ROM)('generateCombined on the real ROM = the original tools composed (AOS_ROM)', () => {
  // through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE): the originals' outputs for
  // unchanged inputs are reused; generateCombined (ours) always runs live
  const fh = require('../tools/re/cache/fuse-headless.cjs') as Any;
  const qh = require('../tools/re/cache/qol-headless.cjs') as Any;
  const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/qol.json'), 'utf8')).onFuse as Any[];
  let rom: Uint8Array;

  /** FuseEngine over the original bundle (fuse-headless engine 'direct'); warnings worded like src/engines/fuse. */
  const fuseStandIn: FuseEngine = {
    version: FUSE_VERSION,
    bundleSha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'research/fuse/aosrando-opt-bundle.js'))).digest('hex'),
    checksum: (r: Bytes) => fh.fuseChecksum(fh.normalizeRom(r)),
    async generate(req: FuseGenerateRequest) {
      if (req.patches && req.patches.mode !== 'none') throw new Error('stand-in Fuse engine: patches not supported');
      const r = await fh.generate({ rom: req.rom, query: fh.buildQuery(req.settings.options, req.settings.seed), engine: 'direct', checksumPolicy: 'warn' });
      const warnings = r.log.checksum.ok ? [] : [`Fuse checksum mismatch: input ${r.log.checksum.computedHex}, clean USA ROM 0x8EC1D811 (the original page only warns)`];
      return { rom: r.rom, filename: r.filename, spoiler: r.log.generationConsole, warnings };
    },
  };

  /** QolEngine over the original bundle (qol-headless direct mode, the app's own reducer and click handler). */
  const qolStandIn: QolEngine = {
    patch(r: Bytes, s: QolSettings) {
      const o: Any = {
        muteBGM: s.muteBGM,
        character: s.character === 'shanoa' ? 1 : 0,
        startingStats: { hp: s.startingStats.hp, mp: s.startingStats.mp, strength: s.startingStats.str, constitution: s.startingStats.con, intelligence: s.startingStats.int, luck: s.startingStats.lck },
        minaHeal: s.minaHeal,
        hammerShop: s.hammerShop,
        equipmentBans: { weapons: [...s.equipmentBans.weapons], armor: [...s.equipmentBans.armor] },
        soulBans: { red: [...s.soulBans.red], blue: [...s.soulBans.blue], yellow: [...s.soulBans.yellow] },
      };
      for (const k of QOL_FLAG_ORDER) o[k] = s[k];
      return qh.patch(r, o);
    },
  };
  const engines = { fuse: fuseStandIn, qol: qolStandIn };

  beforeAll(() => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
  });
  afterAll(() => qh.closeEnv());

  const CASES: [string, string, string][] = [
    ['CopperSoul2026', 'CopperSoul2026', 'CopperSoul'],
    ['CopperSoul2024', 'CopperSoul2024', 'CopperSoul'],
    ['IronSoul', 'IronSoul', 'IronSoul'],
  ];
  // the seeds: tests/tier.ts (the quick tier runs the first and lists the others as skipped)
  const SEEDS = FULL.pipeline.seeds;
  const results = new Map<string, Uint8Array>();

  for (const [presetId, fusePreset, qolPreset] of CASES) {
    for (const seed of SEEDS) {
      itIn(SIZES.pipeline.seeds.includes(seed), it)(`${presetId}, seed ${seed}, both orders`, async () => {
        // reference: the two original tools composed by hand, each using its OWN preset code
        const F = await fh.generate({ rom, preset: fusePreset, seed, engine: 'direct' });
        const A = qh.patch(F.rom, { preset: qolPreset });
        const Q = qh.patch(rom, { preset: qolPreset });
        const B = await fh.generate({ rom: Q, preset: fusePreset, seed, engine: 'direct', checksumPolicy: 'warn' });

        const s = plainPreset(presetId); // the preset's order: QoL first (rb)
        s.fuse.seed = seed;
        const sa: CombinedSettings = { ...s, order: 'fuse-then-qol' };
        const ra = await generateCombined(rom, sa, engines, { identity: memoIdentity(rom) });
        const rb = await generateCombined(rom, s, engines, { identity: memoIdentity(rom) });

        expect(same(ra.rom, A), `fuse-then-qol differs: ${sha1(ra.rom)} vs ${sha1(A)}`).toBe(true);
        expect(same(rb.rom, B.rom), `qol-then-fuse differs: ${sha1(rb.rom)} vs ${sha1(B.rom)}`).toBe(true);
        expect(same(ra.rom, rb.rom)).toBe(false); // the naming-screen markers always differ (docs/re/combo-order.md §3)
        for (const r of [ra, rb]) {
          expect(r.filename).toBe(`aosrand_${seed}_(csqol).gba`);
          expect(r.filename).toBe(expectedOutputName(r === ra ? sa : s));
          expect(r.warnings).toEqual([]);
        }
        // The preset fixes the order too: a different ROM in the other order is not labelled as the preset (UI-PRESET-2).
        const label = combinedPreset(presetId)!.label;
        expect(rb.spoiler.split('\n')).toContain(`Preset: ${label}`);
        expect(ra.spoiler.split('\n')).toContain(`Preset: Custom settings (${label} with Fuse first)`);
        // File names (CV-7): Fuse first, the QoL page renames Fuse's file to ours (checked through the page below); QoL
        // first, the last original is Fuse with its plain name, which the spoiler gives next to ours.
        expect(F.filename).toBe(`aosrand_${seed}.gba`);
        expect(ra.spoiler.split('\n')).toContain(`Output file: ${ra.filename}`);
        expect(B.filename).toBe(`aosrand_${seed}.gba`);
        expect(rb.spoiler.split('\n')).toContain(`Output file: ${rb.filename} (with the QoL patch first the original tools name it ${B.filename}; "_(csqol)" shows the QoL patch is in it)`);
        const logA = ra.spoiler.split('\n');
        const at = logA.indexOf('---- Fuse randomizer log ----');
        expect(logA.slice(at + 1, -1)).toEqual(F.log.generationConsole);
        expect(rb.spoiler.endsWith(B.log.generationConsole.join('\n') + '\n')).toBe(true);

        // ground truth recorded from the real ROM (docs/re/golden/qol.json, seeds 0-4)
        const g = golden.find((x) => x.fusePreset === fusePreset && x.qolPreset === qolPreset && x.seed === seed);
        expect(!!g).toBe(seed >= 0 && seed <= 4);
        if (g) {
          expect(sha1(ra.rom)).toBe(g.output.sha1);
          expect(sha1(rb.rom)).toBe(g.reverseOrder.sha1);
        }
        results.set(`${presetId}:${seed}:A`, ra.rom);
        results.set(`${presetId}:${seed}:B`, rb.rom);
      });
    }
  }

  it('IronSoul seed 2147483647: labels and file names in both orders against the original pages (UI-PRESET-2, CV-7)', async () => {
    const seed = 2147483647;
    const s = plainPreset('IronSoul'); // QoL first (b)
    s.fuse.seed = seed;
    const sa: CombinedSettings = { ...s, order: 'fuse-then-qol' };
    const a = await generateCombined(rom, sa, engines, { presetId: 'IronSoul', identity: memoIdentity(rom) });
    const b = await generateCombined(rom, s, engines, { presetId: 'IronSoul', identity: memoIdentity(rom) });
    // the originals composed by hand, the QoL step through the QoL page's own UI (its download name)
    const F = await fh.generate({ rom, preset: 'IronSoul', seed, engine: 'direct' });
    const A = await qh.patchViaUI(F.rom, { preset: 'IronSoul', filename: F.filename });
    const Q = await qh.patchViaUI(rom, { preset: 'IronSoul', filename: 'Castlevania - Aria of Sorrow (USA).gba' });
    const B = await fh.generate({ rom: Q.bytes, preset: 'IronSoul', seed, engine: 'direct', checksumPolicy: 'warn' });
    expect(same(a.rom, A.bytes)).toBe(true);
    expect(same(b.rom, B.rom)).toBe(true);
    expect(same(a.rom, b.rom)).toBe(false); // two different ROMs for "IronSoul seed 2147483647" ...
    expect(b.spoiler.split('\n')).toContain('Preset: IronSoul'); // ... so only the preset's own order carries its name
    expect(a.spoiler.split('\n')).toContain('Preset: Custom settings (IronSoul with Fuse first)');
    expect(a.filename).toBe(A.downloadName); // Fuse first: the QoL page's own name for Fuse's file
    expect(B.filename).toBe(`aosrand_${seed}.gba`); // QoL first: the last original is Fuse, with its plain name
    expect(b.filename).toBe(`aosrand_${seed}_(csqol).gba`); // ours keeps the suffix on purpose and says so in the spoiler
    expect(b.spoiler.split('\n')).toContain(`Output file: ${b.filename} (with the QoL patch first the original tools name it ${B.filename}; "_(csqol)" shows the QoL patch is in it)`);
    expect([a.filename, b.filename]).toEqual([expectedOutputName(sa), expectedOutputName(s)]);
  });

  it('equals tools/re/combo-oracle.js (engine real) for CopperSoul2026 seed 0', async () => {
    const co = require('../tools/re/cache/combo-oracle.cjs') as Any;
    const r = await co.runCombo({ engine: 'real', rom, fuse: { preset: 'CopperSoul2026', seed: 0 }, qol: { preset: 'CopperSoul' } });
    let A = results.get('CopperSoul2026:0:A');
    let B = results.get('CopperSoul2026:0:B');
    if (!A || !B) {
      const s = plainPreset('CopperSoul2026');
      A = (await generateCombined(rom, { ...s, order: 'fuse-then-qol' }, engines, { identity: memoIdentity(rom) })).rom;
      B = (await generateCombined(rom, { ...s, order: 'qol-then-fuse' }, engines, { identity: memoIdentity(rom) })).rom;
    }
    expect(same(A, r.bytes.A)).toBe(true);
    expect(same(B, r.bytes.B)).toBe(true);
  });
});
