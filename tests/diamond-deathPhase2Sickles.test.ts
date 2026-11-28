// DiamondSoul "Death phase 2: sickles" (mod deathPhase2Sickles, module deathPhase2; docs/re/diamond/bosses.md 6.2):
//   * one layout for the ROM code and the engine: the option byte, the sickles' RAM, the status codes, the sickle tiles'
//     place in the module slot, the vanilla pointers the code uses;
//   * registry entry and the dev test preset;
//   * on a synthetic ROM: the rate byte per choice, the sickle tiles' graphics entry (header 00 04 10 04 + page 1's first
//     2 KiB), the spoiler, the refusal of a ROM whose sickle is not the one the mod was made for;
//   * with AOS_ROM: the checks pass on the clean ROM and on real pipeline outputs, the tiles equal the clean ROM's page 1.
// The emulator test (sickles flying in his second form, drawn from their own slot, his own page kept, lag, the kill) is
// tools/emu/scripts/deathPhase2Sickles-smoke.mjs. Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DIAMOND_PRESETS, applyDiamondPreset, dsMod, matchDiamondPreset, normalizeDiamondSettings } from '../src/core/diamond';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { DEATH, DP_OPT, DP_RAM, DP_SICKLE, DP_SK_RAM, DP_SK_STATUS, ENEMY_RECORD, ENEMY_TABLE, dpSickleGfx } from '../src/engines/diamond/mods/deathPhase2';
import { DP_SICKLE_RATES, dpSicklesSpoiler } from '../src/engines/diamond/mods/deathPhase2Sickles';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
const T = () => DS_TEMPLATES.deathPhase2!;
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const SLOT = () => DS_LAYOUT.modules.deathPhase2!.rom[0]!;
const w32 = (rom: Uint8Array, a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
const sickles = (rate?: string): DiamondSettings => {
  const d = setDiamondModEnabled({ enabled: true }, 'deathPhase2Sickles', true);
  return rate ? setDiamondParam(d, 'deathPhase2Sickles', 'rate', rate) : d;
};
const PAGE1 = 0x08300000; // synthetic: where page 1 of his graphics lies
const PARTS = 0x08301000;
const TABLE = 0x08302000;

/** A blank image with the core's EXPECT bytes, Death as readDeath checks him and the sickle as dpSickleGfx checks it. */
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(DS_TEMPLATES.core!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const e = ENEMY_TABLE + DEATH.id * ENEMY_RECORD;
  w32(rom, e, DEATH.create);
  w32(rom, e + 4, DEATH.update);
  for (const [k, at] of Object.entries(DEATH.literals)) w32(rom, at, DEATH[k as keyof typeof DEATH.literals]);
  w32(rom, DEATH.hpLiteral, 2444);
  w32(rom, DP_SICKLE.literals.spawn, DP_SICKLE.update);
  w32(rom, DP_SICKLE.literals.gfx, DP_SICKLE.gfx);
  w32(rom, DP_SICKLE.literals.sprite, DP_SICKLE.sprite);
  rom.set([2, 4, 4, 2], DP_SICKLE.gfx - GBA);
  w32(rom, DP_SICKLE.gfx + 8, PAGE1);
  rom.set([0, 4, 0x10, 0x10], PAGE1 - GBA);
  for (let i = 0; i < 0x2000; i++) rom[PAGE1 + 4 + i - GBA] = (i * 7 + 3) & 0xff;
  rom.set([121, 0], DP_SICKLE.sprite - GBA);
  w32(rom, DP_SICKLE.sprite + 4, TABLE);
  for (let f = 89; f <= 94; f++) {
    const fr = TABLE + f * 16;
    rom[fr + 5 - GBA] = 1;
    w32(rom, fr + 12, PARTS + (f - 89) * 12);
    const p = PARTS + (f - 89) * 12 - GBA;
    rom.set([0xf8, 0xf8, 0, 0, ((f - 89) % 4) * 16, f >= 93 ? 16 : 0, 16, 16, 0x10, 1, 0, 0], p);
  }
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Death phase 2: sickles - one layout for the ROM code and the engine', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/deathPhase2/death_phase2.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const labels: Record<string, number> = {};
  for (const m of asm.matchAll(/^\.definelabel\s+(\w+),\s+(0x[0-9A-Fa-f]+)/gm)) labels[m[1]!] = Number(m[2]);

  it('option byte, RAM, status codes, the tiles\' place and the vanilla pointers', () => {
    expect(eq.DPO_SKMASK).toBe(DP_OPT.skMask);
    expect(DP_SK_RAM.base).toBe(DP_RAM.base + eq.DPR_SK!);
    expect([eq.DPK_COUNT, eq.DPK_SLOT, eq.DPK_STATUS, eq.DPK_MADE]).toEqual([DP_SK_RAM.count, DP_SK_RAM.slot, DP_SK_RAM.status, DP_SK_RAM.made]);
    expect(eq.DPR_SK! + DP_SK_RAM.made + 1).toBeLessThanOrEqual(DP_RAM.size);
    expect(eq.DPR_SK).toBeGreaterThan(eq.DPR_MUX! + 0x12); // after the multiplexer's last field
    expect(DP_SK_STATUS).toHaveLength(eq.DPSK_REFUSED! + 1);
    expect(asm).toMatch(/^DP_SK_GFX\s+equ DS_SLOT_DEATHPHASE2 \+ 0x1000\b/m);
    expect(DP_SICKLE.entryOffset).toBe(0x1000);
    expect(labels).toMatchObject({ DP_SickleUpdate: DP_SICKLE.update, DP_LoadObjGfx: 0x0803b801 });
    expect(DP_SICKLE.update).toBe(DEATH.sickle);
    // the module slot holds the code below +0x1000 and the tiles' entry after it
    const slot = SLOT();
    expect(slot.endExclusive - slot.start).toBe(0x2000);
    const code = T().templates.deathphase2_code!;
    expect(DS + parseInt(code.site.slice(3), 16) + code.len).toBeLessThanOrEqual(slot.start + DP_SICKLE.entryOffset);
    expect(slot.start + DP_SICKLE.entryOffset + 4 + DP_SICKLE.dataBytes).toBeLessThanOrEqual(slot.endExclusive);
    // the code loads the entry from its fixed place (a literal in the template)
    const lit = (slot.start + DP_SICKLE.entryOffset) >>> 0;
    const le = [lit & 255, (lit >>> 8) & 255, (lit >>> 16) & 255, lit >>> 24].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(code.hex.includes(le) || code.hex.includes(`{u32(ds:deathPhase2.`)).toBe(true);
    // the template's own default: the sickles off
    const opts = hexBytes(code.hex.replace(/\{[^}]+\}/g, '00000000')).slice(parseInt(T().symbols.dp_opts!, 16) - parseInt(code.site.slice(3), 16));
    expect(opts[DP_OPT.skMask]).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------ registry, preset
describe('Death phase 2: sickles - registry and the test preset', () => {
  it('registry: experimental, not a list item, Death gym target, rate 128 / 64 / 32 with 64 by default', () => {
    const m = dsMod('deathPhase2Sickles')!;
    expect(m).toMatchObject({ code: 24, listItem: null, experimental: true, gymTargets: ['death'], modules: ['deathPhase2'] });
    const p = m.params[0]!;
    expect(p.kind === 'choice' && p.choices.map((c) => c.value)).toEqual(['128', '64', '32']);
    expect(normalizeDiamondSettings(sickles()).mods.deathPhase2Sickles).toEqual({ enabled: true, params: { rate: '64' } });
    expect(DP_SICKLE_RATES).toEqual({ '128': 0x7f, '64': 0x3f, '32': 0x1f });
  });

  it('"Test: Death phase 2 sickles": the mod, Hard-mode Death, the gym to Death\'s door with the mid loadout', () => {
    const p = DIAMOND_PRESETS.find((x) => x.id === 'test-death-phase2-sickles')!;
    expect(p).toMatchObject({ devOnly: true, setsGym: true });
    const n = normalizeDiamondSettings(applyDiamondPreset(p.id));
    const onIds = Object.entries(n.mods).filter(([, m]) => m.enabled).map(([k]) => k).sort();
    expect(onIds).toEqual(['deathPhase2Sickles', 'deathSickles', 'gym']);
    expect(n.mods.deathPhase2Sickles.params).toEqual({ rate: '64' });
    expect(n.mods.gym.params).toMatchObject({ autoTarget: 'death', loadout: 'mid' });
    expect(matchDiamondPreset(applyDiamondPreset(p.id))?.id).toBe(p.id);
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('Death phase 2: sickles - the engine on a synthetic ROM', () => {
  it('the rate byte per choice, the tiles\' entry (page 1\'s first 2 KiB), hook 13, the spoiler; nothing outside the module', () => {
    const rom = synthetic();
    const ent = SLOT().start + DP_SICKLE.entryOffset;
    for (const rate of ['128', '64', '32'] as const) {
      const r = diamondLayer.apply(rom, sickles(rate), { seed: 3, cleanRom: rom });
      expect(r.rom[sym('dp_opts') + DP_OPT.skMask - GBA]).toBe(DP_SICKLE_RATES[rate]);
      expect([...r.rom.subarray(ent - GBA, ent + 4 - GBA)]).toEqual([0, 4, 0x10, 0x04]);
      expect(Buffer.from(r.rom.subarray(ent + 4 - GBA, ent + 4 + 0x800 - GBA)).equals(Buffer.from(rom.subarray(PAGE1 + 4 - GBA, PAGE1 + 4 + 0x800 - GBA)))).toBe(true);
      expect(r.spoiler).toContain(`  ${dpSicklesSpoiler(rate)}`);
      expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'deathPhase2', 'deathPhase2Sickles', 'header']);
      for (const w of r.writes.filter((x) => x.owner === 'deathPhase2Sickles')) {
        expect(w.start >= SLOT().start && w.endExclusive <= SLOT().endExclusive, w.start.toString(16)).toBe(true);
      }
      const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
      const hook = r.rom[table + 52]! | (r.rom[table + 53]! << 8) | (r.rom[table + 54]! << 16) | (r.rom[table + 55]! << 24);
      expect(hook >>> 0).toBe((sym('dp_frame') | 1) >>> 0);
    }
  });

  it("the retired switches of the module (double, +25% speed) stay off: their bytes stay 0, the sickles' the same", () => {
    let d = sickles('32');
    const alone = diamondLayer.apply(synthetic(), d, { seed: 3 });
    d = setDiamondModEnabled(d, 'deathPhase2Double', true);
    d = setDiamondModEnabled(d, 'deathPhase2Speed', true);
    const r = diamondLayer.apply(synthetic(), d, { seed: 3 });
    const o = r.rom.slice(sym('dp_opts') - GBA, sym('dp_opts') - GBA + DP_OPT.size);
    expect([o[DP_OPT.double], o[DP_OPT.pattern], o[DP_OPT.skMask]]).toEqual([0, 0, 0x1f]);
    expect(Buffer.from(r.rom).equals(Buffer.from(alone.rom))).toBe(true);
  });

  it('refuses a ROM whose sickle is not the one the mod was made for', () => {
    const bad = (f: (rom: Uint8Array) => void) => {
      const rom = synthetic();
      f(rom);
      return () => diamondLayer.apply(rom, sickles(), { seed: 1 });
    };
    expect(bad((r) => w32(r, DP_SICKLE.literals.spawn, 0x080bdaf3))).toThrow(/update pointer his first form spawns/);
    expect(bad((r) => w32(r, DP_SICKLE.literals.sprite, 0x08249c50))).toThrow(/the sprite its create loads/);
    expect(bad((r) => (r[PAGE1 + 3 - GBA] = 8))).toThrow(/page 1 is not a raw 4-slot block/);
    expect(bad((r) => (r[PARTS + 12 * 5 + 9 - GBA] = 2))).toThrow(/frame 94 part 0/);
    expect(bad((r) => (r[PARTS + 5 - GBA] = 24))).toThrow(/frame 89 part 0/); // gy 24 + 16 > 32
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Death phase 2: sickles on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  const bases: { name: string; rom: Uint8Array; settings: CombinedSettings }[] = [];

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    const cs = plainPreset('CopperSoul2026');
    cs.fuse.seed = 424242;
    const ds = plainPreset('DiamondSoul');
    ds.fuse.seed = 777;
    ds.palette = 'vanilla'; // the preset sets Symphony of the Colors (2026-10-22); no palette provider here
    for (const [name, s] of [['CopperSoul2026 + QoL 424242', cs], ['DiamondSoul base 777', ds]] as const) {
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, rom: r.rom, settings: s });
    }
  }, 600_000);

  it('the clean ROM passes the checks; the tiles are page 1\'s first 2 KiB; frames 89..94 lie inside them', () => {
    const g = dpSickleGfx(clean, 'deathPhase2Sickles', 'test');
    const page1 = (clean[DP_SICKLE.gfx + 8 - GBA]! | (clean[DP_SICKLE.gfx + 9 - GBA]! << 8) | (clean[DP_SICKLE.gfx + 10 - GBA]! << 16) | (clean[DP_SICKLE.gfx + 11 - GBA]! << 24)) >>> 0;
    expect(page1).toBe(0x081ee208);
    expect([...g.subarray(0, 4)]).toEqual([0, 4, 0x10, 0x04]);
    expect(Buffer.from(g.subarray(4)).equals(Buffer.from(clean.subarray(page1 + 4 - GBA, page1 + 4 + 0x800 - GBA)))).toBe(true);
  });

  it('Fuse and the QoL leave his graphics and the sickle alone: the same tiles on every pipeline output', () => {
    const ref = dpSickleGfx(clean, 'deathPhase2Sickles', 'test');
    for (const b of bases) {
      const g = dpSickleGfx(b.rom, 'deathPhase2Sickles', 'test');
      expect(Buffer.from(g).equals(Buffer.from(ref)), b.name).toBe(true);
      const r = diamondLayer.apply(b.rom, sickles(), { seed: b.settings.fuse.seed, cleanRom: clean });
      expect(r.rom[sym('dp_opts') + DP_OPT.skMask - GBA]).toBe(0x3f);
    }
  });

  it('through generateCombined: the DiamondSoul base with the mod builds (_(ds), spoiler line)', async () => {
    const s: CombinedSettings = { ...bases[1]!.settings, diamond: sickles('32') };
    const r = await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: false });
    expect(r.filename).toContain('(ds)');
    expect(r.spoiler).toContain(dpSicklesSpoiler('32'));
  }, 600_000);
});
