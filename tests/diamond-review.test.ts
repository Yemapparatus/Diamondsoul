// Regression tests for the DiamondSoul review findings that need the real engine (and, where marked, the user's clean
// ROM via AOS_ROM): the in-ROM credit text (DS-BYTES-1), the header hash and module-wide parameters (DS-BYTES-2), the
// trampoline check on an input that is not the clean ROM (DS-BYTES-5), the weapon attack byte (DS-EMU-1), the speed
// spoiler counts (DS-EMU-3) and readable glyphs in the spoiler (SPOIL-1). The emulator side of the behavioural
// findings is in tools/emu/scripts (juliusTwin-smoke.mjs "toggle", weaponPerKill-smoke.mjs "graham-good").
// Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DiamondSettings, DsModId, FuseEngine } from '../src/engines/types';
import { DS_MODS, applyDiamondPreset, generateCombined, setDiamondBossParam, setDiamondModEnabled, setDiamondParam } from '../src/core';
import { DS_LAYOUT, diamondLayer } from '../src/engines/diamond/index';
import { creditIsLicenceRelevant, creditLine, diamondCreditText } from '../src/engines/diamond/engine';
import { FUSE_ELEMENT_GLYPHS, GLYPH_FAST, GLYPH_SLOW, eligibleTypes, readableText } from '../src/engines/diamond/mods/enemySpeed';
import { WEAPON_ATK_OFFSET, WEAPON_RECORD_SIZE, WEAPON_TABLE, poolFilter, readWeapons } from '../src/engines/diamond/mods/weaponPerKill';
import { createFuseEngine } from '../src/engines/fuse/index';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const rd32 = (b: Uint8Array, a: number) => (b[a - GBA]! | (b[a - GBA + 1]! << 8) | (b[a - GBA + 2]! << 16) | (b[a - GBA + 3]! << 24)) >>> 0;
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length));
const creditTextOf = (rom: Uint8Array) => {
  const ptr = rd32(rom, 0x087b0010);
  const slot = DS_LAYOUT.modules.credits!.rom[0]!;
  expect(ptr).toBe(slot.start);
  return Buffer.from(rom.subarray(ptr - GBA, slot.endExclusive - GBA)).toString('latin1').replace(/\0+$/, '');
};

// ------------------------------------------------------------------------------------------------ no ROM needed
describe('review fixes without a ROM', () => {
  it('DS-BYTES-1: every credit the registry can ever name fits the credit slot at once', () => {
    const all = [...new Set(DS_MODS.flatMap((m) => m.credits.map(creditLine)))];
    const slot = DS_LAYOUT.modules.credits!.rom[0]!;
    expect(diamondCreditText(all).length + 1).toBeLessThanOrEqual(slot.endExclusive - slot.start);
    // the third-party-derived credit is licence-relevant (it goes first)
    const xanthus = DS_MODS.flatMap((m) => m.credits).find((c) => c.module === 'roomEffects')!;
    expect(creditIsLicenceRelevant(DS_LAYOUT, xanthus)).toBe(true);
    expect(creditIsLicenceRelevant(DS_LAYOUT, DS_MODS.find((m) => m.id === 'enemySpeed')!.credits[0]!)).toBe(false);
  });

  it('SPOIL-1: the spoiler shows the speed arrows and Fuse element glyphs readably; raw codes only on request', () => {
    expect(readableText([0x5a, 0x6d, 0x20, 0x52, 0x2d, 0x8b, 0x2c, GLYPH_FAST])).toBe('Zm R-[Thunder],↑');
    expect(readableText([0x57, 0x2d, 0x8a, 0x2c, 0x52, 0x2d, 0x89, 0x2c, GLYPH_SLOW, GLYPH_SLOW])).toBe('W-[Water],R-[Flame],↓↓');
    expect(readableText([GLYPH_FAST, 0x8b], true)).toBe('↑{147}[Thunder]{139}');
    expect(readableText([0xc0])).toBe('<192>');
    // Fuse's nine element glyphs (FontCustom codes 136-143 and 146)
    expect(Object.keys(FUSE_ELEMENT_GLYPHS).map(Number)).toEqual([136, 137, 138, 139, 140, 141, 142, 143, 146]);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('review fixes on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let fuse: FuseEngine;
  const ctx = (over: Record<string, unknown> = {}) => ({ seed: 3, cleanRom: clean, fuse: plainPreset('CopperSoul2026').fuse, qol: null, ...over });

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    // every mod at once includes Kaizo Graham, which links fusecv's bundled patch file (tests/diamond-kaizoGraham.test.ts)
    const { addRelinkPatchFile } = await import('../src/engines/diamond/relinkAdapter/patches');
    const tar = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    if (fs.existsSync(tar)) addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    fuse = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
  });

  it('DS-BYTES-1: with every mod at once (test build) every credit is in the ROM text, the third-party one first', () => {
    let d: DiamondSettings = applyDiamondPreset('test-all');
    for (const m of DS_MODS) d = setDiamondModEnabled(d, m.id, true); // (the retired ones stay off)
    const r = diamondLayer.apply(clean, d, ctx({ test: true }));
    expect(r.testBuild).toBe(true);
    const text = creditTextOf(r.rom);
    expect(text).toBe(diamondCreditText(r.credits));
    for (const c of r.credits) expect(text).toContain(c);
    expect(r.credits[0]).toMatch(/^Xanthus: windy and bouncy room modifiers/);
    // the finding's second case: enemy speed + room effects (the Xanthus credit came after the speed credits); since
    // 2026-10-22 an arena effect comes from a boss challenge (Creaking Skull's, its swarm off)
    const arena = setDiamondParam(setDiamondParam(setDiamondModEnabled({ enabled: true }, 'creakingSkull', true), 'creakingSkull', 'swarm', 'off'), 'creakingSkull', 'roomEffect', 'windy');
    const two = diamondLayer.apply(clean, setDiamondModEnabled(arena, 'enemySpeed', true), ctx());
    const t2 = creditTextOf(two.rom);
    for (const c of two.credits) expect(t2).toContain(c);
    expect(t2.startsWith('DiamondSoul. Xanthus: windy and bouncy room modifiers')).toBe(true);
  });

  it('DS-BYTES-2: a module owner that is off counts only its module-wide parameters (bytes and hash agree)', () => {
    const base = (owner: DsModId, user: DsModId): DiamondSettings => setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, user, true), owner, false);
    const param = (s: DiamondSettings, owner: DsModId, k: string, v: unknown) =>
      k === 'bosses' ? setDiamondBossParam(s, owner, 'bosses', Object.keys(v as object)[0] as never, Object.values(v as object)[0] as string) : setDiamondParam(s, owner, k, v as never);
    // the speed module's owner (Kaizo Graham's final form uses the module): only its lag guard counts
    const c = { owner: 'enemySpeed' as DsModId, user: 'kaizoGraham' as DsModId, inert: [['profile', 'wild'], ['includeBosses', false], ['tag', 'glyph']] as [string, unknown][], wide: ['budget', 30] as [string, unknown] };
    const r0 = diamondLayer.apply(clean, base(c.owner, c.user), ctx());
    for (const [k, v] of c.inert) expect(same(diamondLayer.apply(clean, param(base(c.owner, c.user), c.owner, k, v), ctx()).rom, r0.rom), `${c.owner}.${k} (off) must not change the ROM`).toBe(true);
    const wide = diamondLayer.apply(clean, setDiamondParam(base(c.owner, c.user), c.owner, c.wide[0], c.wide[1] as never), ctx());
    expect(same(wide.rom, r0.rom), `${c.owner}.${c.wide[0]} is module-wide`).toBe(false);
    expect(rd32(wide.rom, 0x087b000c)).not.toBe(rd32(r0.rom, 0x087b000c));
    // the retired owners (Windy / bouncy arenas, Boss swarms, since 2026-10-22): every parameter, the module-wide ones
    // too, stays at its default, so none changes a byte or the hash
    const retired: { owner: DsModId; params: [string, unknown][] }[] = [
      { owner: 'roomEffects', params: [['bosses', { death: 'windy' }], ['warmupFrames', 300], ['label', false]] },
      { owner: 'swarms', params: [['bosses', { creakingSkull: 'ghost' }], ['swarmMax', 1], ['ghostDelay', 300]] },
    ];
    for (const x of retired) {
      const b0 = diamondLayer.apply(clean, base(x.owner, 'greatArmor'), ctx());
      for (const [k, v] of x.params) {
        for (const on of [false, true]) {
          const s = param(on ? setDiamondModEnabled(base(x.owner, 'greatArmor'), x.owner, true) : base(x.owner, 'greatArmor'), x.owner, k, v);
          const r = diamondLayer.apply(clean, s, ctx());
          expect(same(r.rom, b0.rom), `${x.owner}.${k} (retired, ${on ? 'on' : 'off'})`).toBe(true);
        }
      }
    }
  });

  it('DS-BYTES-5: an input that is not the clean ROM still gets its trampoline slots checked', () => {
    const other = clean.slice();
    other[0x7ffff0] ^= 0xff; // not the clean ROM any more (a byte no stage uses), so no clean ROM is passed
    const s = setDiamondModEnabled({ enabled: true }, 'enemySpeed', true);
    expect(() => diamondLayer.apply(other, s, { seed: 1 })).not.toThrow();
    other[DS_LAYOUT.trampolines.speed!.start - GBA + 3] ^= 0x20; // another patch changed the French text there
    expect(() => diamondLayer.apply(other, s, { seed: 1 })).toThrowError(expect.objectContaining({ code: 'TRAMPOLINE_CHANGED' }));
  });

  it('DS-EMU-1: weapon attack is the byte at +0x0A (Burtgang 50, not 306); a lowered Burtgang is filtered', () => {
    const w = readWeapons(clean);
    expect(w[14]!.atk).toBe(50);
    expect(clean[WEAPON_TABLE - GBA + 14 * WEAPON_RECORD_SIZE + WEAPON_ATK_OFFSET + 1]).toBe(1); // Burtgang's DEF byte
    for (const x of w) expect(x.atk).toBeLessThan(256);
    const fused = clean.slice();
    fused[WEAPON_TABLE - GBA + 14 * WEAPON_RECORD_SIZE + WEAPON_ATK_OFFSET] = 1; // Fuse's weapon stats cut Burtgang to ATK 1
    const f = poolFilter({ rom: fused, cleanRom: clean, starter: 0, bans: [], excludeOp: false, atkFloorPercent: 50 });
    expect(f.reason(14)).toBe('weak');
    expect(f.weak).toContainEqual([14, 1, 50]);
  });

  it('DS-EMU-3: the speed spoiler never counts more changed types than it rolls (bosses never rolled; Graham never a rolled type)', () => {
    // (Graham always faster, which forced his class, is retired since 2026-10-22: switched on it stays off)
    let d = setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'enemySpeed', true), 'grahamSpeed', true);
    d = setDiamondParam(setDiamondParam(d, 'enemySpeed', 'profile', 'allminus'), 'enemySpeed', 'includeBosses', false);
    d = setDiamondParam(d, 'grahamSpeed', 'percent', '25');
    const r = diamondLayer.apply(clean, d, ctx({ test: true }));
    const line = r.spoiler.find((l) => l.includes('Enemy speed ('))!;
    const m = /: (\d+) faster, (\d+) slower of (\d+) types/.exec(line)!;
    expect(Number(m[3])).toBe(eligibleTypes().length);
    expect(Number(m[1]) + Number(m[2])).toBeLessThanOrEqual(Number(m[3]));
    expect([Number(m[1]), Number(m[2])]).toEqual([0, eligibleTypes().length]);
    // Graham is never counted (or listed) as a rolled type, and no forced class of his is written any more
    expect(line).not.toContain('0x6F');
    expect(r.spoiler.some((l) => l.startsWith('  Graham: always'))).toBe(false);
  });

  it('SPOIL-1: a real CopperSoul 2026 + DiamondSoul (test) spoiler has no raw glyph codes', async () => {
    const s = plainPreset('CopperSoul2026');
    s.fuse.seed = 424242;
    s.diamond = applyDiamondPreset('test');
    const r = await generateCombined(clean, s, { fuse, qol: createQolEngine() }, { diamondTest: false });
    const speed = r.spoiler.split('\n').filter((l) => l.includes('Enemy speed rules:'));
    expect(speed.length).toBe(1);
    expect(speed[0]).not.toMatch(/<1[34]\d>/);
    // since 2026-10-20 the tag is always +Sp / -Sp: no arrow glyph anywhere; a shortened Fuse name shows its element
    // glyphs by name
    expect(speed[0]).toMatch(/name tags: \+Sp \(faster\) \/ -Sp \(slower\) on \d+ names/);
    expect(speed[0]).not.toMatch(/[↑↓]/);
    if (/shortened to fit: .*[WR]-/.test(speed[0]!)) expect(speed[0]).toMatch(/shortened to fit: .*[WR]-\[(Slash|Flame|Water|Thunder|Dark|Holy|Poison|Curse|Stone)\]/);
  }, 120_000);
});
