// DiamondSoul Hard-mode Death (mod "deathSickles", docs/DIAMONDSOUL-DESIGN.md 3.1):
//   * the module (src-asm/diamond/deathSickles) declares the two vanilla instructions as EXPECT and has no code;
//   * on a synthetic ROM: the immediates per level, nothing else (no core, no hook), the spoiler line, the refusal of
//     a changed site;
//   * with AOS_ROM: the EXPECT bytes equal the clean ROM; on the clean ROM and on real pipeline outputs (Fuse
//     CopperSoul2026 + QoL in both orders = area randomizer + dead-end boss shuffle, Fuse AreaExpert alone = boss
//     shuffle, area randomizer, enemy randomizer, Double Chaos) only the two sites, the header and the credit text
//     change; the sites are never written by Fuse or the QoL; the pipeline names the file _(ds), recomputes the
//     naming-screen markers and prints the spoiler line.
// The emulator test (sickles counted per frame in the gym's Death fight) is tools/emu/scripts/deathSickles-smoke.mjs.
// Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { MARKER_TABLE, MARKER_TABLE_LEN, generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { DEATH_SICKLE_MASKS, DEATH_VANILLA_MASKS, deathSickleMasks } from '../src/engines/diamond/mods/deathSickles';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const NORMAL = 0x080be92e;
const HARD = 0x080be93c;
type Level = keyof typeof DEATH_SICKLE_MASKS;
const LEVELS: Level[] = ['hard', 'harder', 'hardest'];

const deathOnly = (level: Level): DiamondSettings => setDiamondParam(setDiamondModEnabled({ enabled: true }, 'deathSickles', true), 'deathSickles', 'level', level);
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
/** Every ROM byte that differs, as GBA addresses. */
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [range(DS_LAYOUT.sites.deathMaskNormal!), range(DS_LAYOUT.sites.deathMaskHard!), range(DS_LAYOUT.modules.header!.rom[0]!), range(DS_LAYOUT.modules.credits!.rom[0]!)];

/** The bytes a level must leave at the two sites (imm8 + opcode byte 0x20 of movs r0,#imm8). */
function expectSites(rom: Uint8Array, level: Level) {
  const m = deathSickleMasks(level);
  expect([rom[NORMAL - GBA], rom[NORMAL - GBA + 1]]).toEqual([m.normal, 0x20]);
  expect([rom[HARD - GBA], rom[HARD - GBA + 1]]).toEqual([m.hard, 0x20]);
}

// ------------------------------------------------------------------------------------------------ module
describe('Hard-mode Death: module and masks', () => {
  it('the template declares the two vanilla instructions (assembled from mnemonics) and holds no code', () => {
    const t = DS_TEMPLATES.deathSickles!;
    expect(t.module).toBe('deathSickles');
    expect(t.frameHook).toBeNull();
    expect(t.templates).toEqual({});
    expect(t.expect).toEqual({
      deathmasknormal: { site: '0x080BE92E', len: 2, hex: '7f20' }, // movs r0,#0x7F
      deathmaskhard: { site: '0x080BE93C', len: 2, hex: '3f20' }, // movs r0,#0x3F
    });
    expect(DS_LAYOUT.modules.deathSickles!.sites).toEqual(['deathMaskNormal', 'deathMaskHard']);
    expect(DS_LAYOUT.modules.deathSickles!.rom).toEqual([]);
    expect(DS_LAYOUT.modules.deathSickles!.hook).toBeNull();
  });

  it('masks per level: one sickle per 64 / 32 / 16 frames; a hard-mode file never gets easier', () => {
    expect(deathSickleMasks('hard')).toEqual({ normal: 0x3f, hard: 0x3f });
    expect(deathSickleMasks('harder')).toEqual({ normal: 0x1f, hard: 0x1f });
    expect(deathSickleMasks('hardest')).toEqual({ normal: 0x0f, hard: 0x0f });
    expect(DEATH_VANILLA_MASKS).toEqual({ normal: 0x7f, hard: 0x3f });
    for (const l of LEVELS) expect(deathSickleMasks(l).hard).toBeLessThanOrEqual(DEATH_VANILLA_MASKS.hard);
    expect(deathSickleMasks('unknown')).toEqual(deathSickleMasks('hard'));
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('Hard-mode Death: engine on a synthetic ROM', () => {
  const synthetic = () => {
    const rom = new Uint8Array(0x800000);
    rom.set(hexBytes(DS_TEMPLATES.deathSickles!.expect.deathmasknormal!.hex), NORMAL - GBA);
    rom.set(hexBytes(DS_TEMPLATES.deathSickles!.expect.deathmaskhard!.hex), HARD - GBA);
    return rom;
  };

  for (const level of LEVELS) {
    it(`${level}: the immediates, the header and the credits; no core, no hook`, () => {
      const rom = synthetic();
      const r = diamondLayer.apply(rom, deathOnly(level), { seed: 7 });
      expect(r.testBuild).toBe(false);
      expectSites(r.rom, level);
      for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
      // only the imm8 bytes of the sites change (1 byte each; the hard-mode site only above Hard)
      const siteBytes = diff(rom, r.rom).filter((a) => a < 0x08700000);
      expect(siteBytes).toEqual(level === 'hard' ? [NORMAL] : [NORMAL, HARD]);
      expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['credits', 'deathSickles', 'header']);
      expect(r.spoiler.some((l) => l.startsWith(`  Death: a homing sickle every ${deathSickleMasks(level).normal + 1} frames in his first form`))).toBe(true);
      // the core was not written (no frame hook, no stamp stub)
      const core = DS_LAYOUT.modules.core!.rom[0]!;
      expect(r.rom.subarray(core.start - GBA, core.endExclusive - GBA).every((b) => b === 0)).toBe(true);
    });
  }

  it('refuses a ROM whose site was changed by another patch (nothing written)', () => {
    const rom = synthetic();
    rom[NORMAL - GBA] = 0x5f;
    expect(() => diamondLayer.apply(rom, deathOnly('harder'), { seed: 1 })).toThrow(/is not what DiamondSoul expects/);
    const rom2 = synthetic();
    rom2[HARD - GBA + 1] = 0x21; // movs r1,#0x3F
    expect(() => diamondLayer.apply(rom2, deathOnly('hardest'), { seed: 1 })).toThrow(/0x080BE93D/);
    // Hard leaves the hard-mode site alone, so it does not depend on it
    expect(diamondLayer.apply(rom2, deathOnly('hard'), { seed: 1 }).rom[NORMAL - GBA]).toBe(0x3f);
  });

  it('is deterministic and independent of the seed (no rolls)', () => {
    const a = diamondLayer.apply(synthetic(), deathOnly('harder'), { seed: 1 }).rom;
    const b = diamondLayer.apply(synthetic(), deathOnly('harder'), { seed: 99 }).rom;
    // the header carries the settings hash only, so the two outputs are equal
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Hard-mode Death on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string; markers: Uint8Array }[] = [];

  const configs = (): { name: string; settings: CombinedSettings }[] => {
    const cs: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'fuse-then-qol' }; // the preset applies QoL first
    cs.fuse.seed = 424242;
    const rev: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'qol-then-fuse' };
    rev.fuse.seed = 777;
    const ae = plainPreset('fuse:AreaExpert');
    ae.fuse.seed = 4242;
    return [
      { name: 'CopperSoul2026 + QoL, fuse-then-qol, seed 424242', settings: cs },
      { name: 'CopperSoul2026 + QoL, qol-then-fuse, seed 777', settings: rev },
      { name: 'Fuse AreaExpert (no QoL), seed 4242', settings: ae },
    ];
  };

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    for (const c of configs()) {
      const r = await generateCombined(clean, { ...c.settings, diamond: null }, { fuse, qol }, { identity });
      bases.push({ ...c, rom: r.rom, filename: r.filename, markers: r.rom.slice(MARKER_TABLE, MARKER_TABLE + MARKER_TABLE_LEN) });
    }
  }, 600_000);

  it('the EXPECT instructions are the clean ROM bytes at both sites', () => {
    for (const e of Object.values(DS_TEMPLATES.deathSickles!.expect)) {
      const at = parseInt(e.site, 16) - GBA;
      expect(Buffer.from(clean.subarray(at, at + e.len)).toString('hex'), e.site).toBe(e.hex);
    }
  });

  for (const level of LEVELS) {
    it(`${level} on the clean ROM: only the sites, the header and the credits change`, () => {
      const r = diamondLayer.apply(clean, deathOnly(level), { seed: 1, cleanRom: clean });
      expectSites(r.rom, level);
      const d = diff(clean, r.rom);
      for (const a of d) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
      expect(d.filter((a) => a < 0x08700000)).toEqual(level === 'hard' ? [NORMAL] : [NORMAL, HARD]);
    });
  }

  it('Fuse and the QoL never write the sites; on every pipeline output the mod changes only its sites (+ header, credits)', () => {
    for (const b of bases) {
      for (const s of [NORMAL, NORMAL + 1, HARD, HARD + 1]) expect(b.rom[s - GBA], `${b.name} ${s.toString(16)}`).toBe(clean[s - GBA]);
      for (const level of LEVELS) {
        const r = diamondLayer.apply(b.rom, deathOnly(level), { seed: b.settings.fuse.seed, cleanRom: clean });
        expectSites(r.rom, level);
        for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${level} ${a.toString(16)}`).toBe(true);
        // and the written ranges never overlap a byte Fuse or the QoL changed
        for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(b.rom[a - GBA], `${b.name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
      }
    }
  });

  it('DiamondSoul on with this mod off (any level set) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { deathSickles: { enabled: false, params: { level: 'hardest' } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 600_000);

  it('through generateCombined: _(ds) file name, the spoiler line, markers recomputed, nothing else changed', async () => {
    for (const b of bases) {
      const s: CombinedSettings = { ...b.settings, diamond: deathOnly('harder') };
      const r = await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: false });
      expect(r.spoiler).toMatch(/^DiamondSoul layer: applied/m);
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      expect(r.spoiler).toContain('  Death: a homing sickle every 32 frames in his first form (Harder; normal game 128); hard-mode files every 32');
      expectSites(r.rom, 'harder');
      const markers = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, markers]), `${b.name} ${a.toString(16)}`).toBe(true);
      // Fuse's ChecksumDisplay table: recomputed over the final ROM, so it differs from the plain output's
      expect(Buffer.from(r.rom.subarray(markers[0] - GBA, markers[1] - GBA)).equals(Buffer.from(b.markers))).toBe(false);
    }
  }, 600_000);
});
