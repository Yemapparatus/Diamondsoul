// DiamondSoul "Legion: tough corpses, early lasers" (mod "legionCorpses", docs/DIAMONDSOUL-DESIGN.md 3.13):
//   * the module (src-asm/diamond/legionCorpses) declares the three vanilla sites as EXPECT and the replacement
//     instructions as fixed-site templates (no code, no RAM, no hook);
//   * on a synthetic ROM: the corpse HP immediates, the two laser gates, each part only when it changes something,
//     the spoiler line, the refusal of a changed site, the parameter range;
//   * with AOS_ROM: the EXPECT bytes equal the clean ROM; on the clean ROM and on real pipeline outputs (CopperSoul2026
//     + QoL, the DiamondSoul ruleset's base) only the sites, the header and the credit text change, and Fuse and the
//     QoL never write the sites.
// The emulator test (corpse HP at spawn, the cap, the three arms at the first break, the kill) is
// tools/emu/scripts/legionCorpses-smoke.mjs. Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { dsMod, generateCombined, identifyRom, normalizeDiamondSettings, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { LEGION_CORPSE_DEFAULT_HP, LEGION_CORPSE_VANILLA_HP } from '../src/engines/diamond/mods/legionCorpses';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const HP_SITE = 0x0809f3be;
const ARM2 = 0x0809ce0c;
const ARM3 = 0x0809cec0;
const T = () => DS_TEMPLATES.legionCorpses!;

const legionOnly = (params: { corpseHp?: number; earlyLasers?: boolean } = {}): DiamondSettings => {
  let d = setDiamondModEnabled({ enabled: true }, 'legionCorpses', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'legionCorpses', k, v);
  return d;
};
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const SITES = ['legionCorpseHp', 'legionArm2Gate', 'legionArm3Gate'] as const;
const ALLOWED = [...SITES.map((s) => range(DS_LAYOUT.sites[s]!)), range(DS_LAYOUT.modules.header!.rom[0]!), range(DS_LAYOUT.modules.credits!.rom[0]!)];
const hexAt = (rom: Uint8Array, addr: number, len: number) => Buffer.from(rom.subarray(addr - GBA, addr - GBA + len)).toString('hex');

/** The 16 bytes the HP site must hold for `hp`: the lc_hp template with movs r0,#(hp >> 8) and adds r0,#(hp & 0xFF). */
function hpBlock(hp: number): string {
  const b = hexBytes(T().templates.lc_hp!.hex);
  b[6] = hp >> 8;
  b[10] = hp & 0xff;
  return Buffer.from(b).toString('hex');
}

/** Runs the Thumb instructions of the HP block on a tiny model: r0 must end as the HP and r1 as the parent's attack. */
function emulateHpBlock(bytes: Uint8Array, attack: number): { hp: number; attack: number } {
  const PARENT = 0x100;
  const CORPSE = 0x200;
  const mem = new Uint8Array(0x300);
  mem[PARENT + 0x3c] = attack;
  const r = [0, 0, 0, 0, CORPSE, PARENT]; // r4 = the corpse, r5 = its parent (the shell piece's Legion)
  for (let i = 0; i < bytes.length; i += 2) {
    const op = bytes[i]! | (bytes[i + 1]! << 8);
    const rd = op & 7;
    const rn = (op >> 3) & 7;
    if ((op & 0xfe00) === 0x1c00) r[rd] = r[rn]! + ((op >> 6) & 7); // adds rd,rn,#imm3
    else if ((op & 0xf800) === 0x2000) r[(op >> 8) & 7] = op & 0xff; // movs rd,#imm8
    else if ((op & 0xf800) === 0x3000) r[(op >> 8) & 7] = r[(op >> 8) & 7]! + (op & 0xff); // adds rd,#imm8
    else if ((op & 0xf800) === 0x0000) r[rd] = r[rn]! << ((op >> 6) & 0x1f); // lsls rd,rm,#imm5
    else if ((op & 0xf800) === 0x7800) r[rd] = mem[r[rn]! + ((op >> 6) & 0x1f)]!; // ldrb rt,[rn,#imm5]
    else if ((op & 0xf800) === 0x7000) mem[r[rn]! + ((op >> 6) & 0x1f)] = r[rd]! & 0xff; // strb rt,[rn,#imm5]
    else if ((op & 0xfe00) === 0x5c00) r[rd] = mem[r[rn]! + r[(op >> 6) & 7]!]!; // ldrb rt,[rn,rm]
    else if ((op & 0xfe00) === 0x5400) mem[r[rn]! + r[(op >> 6) & 7]!] = r[rd]! & 0xff; // strb rt,[rn,rm]
    else if ((op & 0xf800) === 0x8000) { const a = r[rn]! + ((op >> 6) & 0x1f) * 2; mem[a] = r[rd]! & 0xff; mem[a + 1] = (r[rd]! >> 8) & 0xff; } // strh rt,[rn,#imm5*2]
    else if (op === 0x46c0) continue; // nop
    else throw new Error(`unexpected opcode ${op.toString(16)}`);
  }
  return { hp: mem[CORPSE + 0x34]! | (mem[CORPSE + 0x35]! << 8), attack: mem[CORPSE + 0x3c]! };
}

// ------------------------------------------------------------------------------------------------ module
describe('Legion corpses: module, templates and registry', () => {
  it('the template declares the three vanilla sites (assembled from mnemonics) and the replacements, no code', () => {
    const t = T();
    expect(t.module).toBe('legionCorpses');
    expect(t.frameHook).toBeNull();
    expect(t.expect).toEqual({
      legioncorpsehp: { site: '0x0809F3BE', len: 16, hex: '281c3c300178201c3c300170c820a086' }, // ... movs r0,#200; strh r0,[r4,#0x34]
      legionarm2gate: { site: '0x0809CE0C', len: 4, hex: '0f284ed1' }, // cmp r0,#15; bne 0x0809CEAE
      legionarm3gate: { site: '0x0809CEC0', len: 4, hex: '0f284ed1' }, // cmp r0,#15; bne 0x0809CF62
    });
    expect(t.templates.lc_arm2).toMatchObject({ site: '0x0809CE0C', len: 4, holes: 0, hex: '00284ed0' }); // cmp r0,#0; beq (same target)
    expect(t.templates.lc_arm3).toMatchObject({ site: '0x0809CEC0', len: 4, holes: 0, hex: '00284ed0' });
    expect(t.templates.lc_hp).toMatchObject({ site: '0x0809F3BE', len: 16, holes: 0 });
    expect(DS_LAYOUT.modules.legionCorpses!.sites).toEqual([...SITES]);
    expect(DS_LAYOUT.modules.legionCorpses!.rom).toEqual([]);
    expect(DS_LAYOUT.modules.legionCorpses!.hook).toBeNull();
  });

  it('the repacked HP block copies the attack byte as before and stores the HP; the vanilla block stores 200', () => {
    expect(emulateHpBlock(hexBytes(T().expect.legioncorpsehp!.hex), 55)).toEqual({ hp: 200, attack: 55 });
    for (const hp of [50, 200, 255, 256, 500, 1000, 2000, 0x7fff]) expect(emulateHpBlock(hexBytes(hpBlock(hp)), 77)).toEqual({ hp, attack: 77 });
  });

  it('registry: experimental, not a list item, Legion gym target, HP 500 and early lasers by default', () => {
    const m = dsMod('legionCorpses')!;
    expect(m.code).toBe(23);
    expect(m.listItem).toBeNull();
    expect(m.experimental).toBe(true);
    expect(m.gymTargets).toEqual(['legion']);
    expect(m.modules).toEqual(['legionCorpses']);
    const n = normalizeDiamondSettings(legionOnly());
    expect(n.mods.legionCorpses).toEqual({ enabled: true, params: { corpseHp: 500, earlyLasers: true } });
    expect(LEGION_CORPSE_DEFAULT_HP).toBe(500);
    // out-of-range HP is clamped by the settings normalization
    expect(normalizeDiamondSettings(legionOnly({ corpseHp: 99999 })).mods.legionCorpses.params.corpseHp).toBe(2000);
    expect(normalizeDiamondSettings(legionOnly({ corpseHp: 1 })).mods.legionCorpses.params.corpseHp).toBe(50);
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('Legion corpses: engine on a synthetic ROM', () => {
  const synthetic = () => {
    const rom = new Uint8Array(0x800000);
    for (const e of Object.values(T().expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
    return rom;
  };

  it('defaults: corpses with 500 HP and both laser gates; only the sites, the header and the credits change', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, legionOnly(), { seed: 7 });
    expect(r.testBuild).toBe(false);
    expect(hexAt(r.rom, HP_SITE, 16)).toBe(hpBlock(500));
    expect(hexAt(r.rom, ARM2, 4)).toBe('00284ed0');
    expect(hexAt(r.rom, ARM3, 4)).toBe('00284ed0');
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['credits', 'header', 'legionCorpses']);
    expect(r.spoiler).toContain('  Legion: corpses with 500 HP (the game: 200; at most four at a time, unchanged); all three laser arms come out when the first shell piece breaks');
    const core = DS_LAYOUT.modules.core!.rom[0]!;
    expect(r.rom.subarray(core.start - GBA, core.endExclusive - GBA).every((b) => b === 0)).toBe(true);
  });

  it('each part is written only when it changes something', () => {
    const lasersOnly = diamondLayer.apply(synthetic(), legionOnly({ corpseHp: LEGION_CORPSE_VANILLA_HP }), { seed: 1 });
    expect(hexAt(lasersOnly.rom, HP_SITE, 16)).toBe(T().expect.legioncorpsehp!.hex);
    expect(hexAt(lasersOnly.rom, ARM2, 4)).toBe('00284ed0');
    const hpOnly = diamondLayer.apply(synthetic(), legionOnly({ corpseHp: 800, earlyLasers: false }), { seed: 1 });
    expect(hexAt(hpOnly.rom, HP_SITE, 16)).toBe(hpBlock(800));
    expect(hexAt(hpOnly.rom, ARM2, 4)).toBe('0f284ed1');
    expect(hexAt(hpOnly.rom, ARM3, 4)).toBe('0f284ed1');
    expect(hpOnly.spoiler.some((l) => l.includes("laser arms in the game's order"))).toBe(true);
  });

  it('refuses a ROM whose site was changed by another patch', () => {
    const rom = synthetic();
    rom[ARM3 - GBA] = 0x0e;
    expect(() => diamondLayer.apply(rom, legionOnly(), { seed: 1 })).toThrow(/0x0809CEC0/);
    const rom2 = synthetic();
    rom2[HP_SITE - GBA + 12] = 0xc9; // movs r0,#201
    expect(() => diamondLayer.apply(rom2, legionOnly(), { seed: 1 })).toThrow(/is not what DiamondSoul expects/);
    // with the game's HP the HP site is not touched, so a changed HP site does not matter
    expect(hexAt(diamondLayer.apply(rom2, legionOnly({ corpseHp: 200 }), { seed: 1 }).rom, ARM2, 4)).toBe('00284ed0');
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Legion corpses on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  const bases: { name: string; rom: Uint8Array; seed: number }[] = [];

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    const cs: CombinedSettings = plainPreset('CopperSoul2026');
    cs.fuse.seed = 424242;
    const ds: CombinedSettings = plainPreset('DiamondSoul');
    ds.fuse.seed = 777;
    ds.palette = 'vanilla'; // the preset sets Symphony of the Colors (2026-10-22); no palette engine here
    for (const [name, s] of [['CopperSoul2026 + QoL 424242', cs], ['DiamondSoul base (IronSoul + weapon stats, QoL first) 777', ds]] as const) {
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, rom: r.rom, seed: s.fuse.seed });
    }
  }, 600_000);

  it('the EXPECT bytes are the clean ROM bytes at all three sites', () => {
    for (const e of Object.values(T().expect)) expect(hexAt(clean, parseInt(e.site, 16), e.len), e.site).toBe(e.hex);
  });

  it('on the clean ROM: only the sites, the header and the credits change', () => {
    const r = diamondLayer.apply(clean, legionOnly(), { seed: 1, cleanRom: clean });
    expect(hexAt(r.rom, HP_SITE, 16)).toBe(hpBlock(500));
    for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
  });

  it('Fuse and the QoL never write the sites; on their outputs the mod changes only its sites (+ header, credits)', () => {
    for (const b of bases) {
      for (const s of SITES) {
        const site = DS_LAYOUT.sites[s]!;
        expect(hexAt(b.rom, site.start, site.endExclusive - site.start), `${b.name} ${s}`).toBe(hexAt(clean, site.start, site.endExclusive - site.start));
      }
      const r = diamondLayer.apply(b.rom, legionOnly(), { seed: b.seed, cleanRom: clean });
      for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${a.toString(16)}`).toBe(true);
      expect(hexAt(r.rom, ARM2, 4)).toBe('00284ed0');
    }
  });
});
