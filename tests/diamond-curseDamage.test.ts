// DiamondSoul "Curse damage" (mod "curseDamage", docs/DIAMONDSOUL-DESIGN.md 3.14; the site owner's request of
// 2026-10-25: one of Soma's Curse hits on a Curse-weak enemy adds 1-50 % of its current HP, set or rolled per seed,
// instead of the game's 25 %):
//   * the module (src-asm/diamond/curseDamage): the bonus site of CalcDamageToEnemy as EXPECT, the BL, the trampoline
//     and the routine; asm constants = TS; the registry entry (code 28, parameter order, defaults, ranges);
//   * the written code run on a small Thumb model, from the site through the BL, the trampoline and cd_bonus (BIOS
//     divide) back to the site: HP * percent / 100 (HP below 0: HP >> 2), r1-r3 kept; at 25 % the routine adds
//     exactly what the game's code adds;
//   * the engine on a synthetic ROM: only the site, the trampoline, the slot, the header and the credits change; at
//     25 % (set or rolled) the site and the trampoline keep the game's bytes; the roll is the mod's own stream, drawn
//     also for a set percentage; refusals; the link record;
//   * with AOS_ROM: the EXPECT bytes and the trampoline's CRC are the clean ROM's; Fuse and the QoL never write the site
//     or the trampoline; on real pipeline outputs the mod changes only its ranges (also through the CRC check).
// The emulator test (the same Muramasa hit on Manticore at several percentages) is
// tools/emu/scripts/curseDamage-smoke.mjs. Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import {
  decodeDiamondLink,
  diamondLinkBytes,
  dsMod,
  encodeDiamondLink,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, DiamondError, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import { CURSE_OPT, CURSE_VANILLA_PERCENT, curseBonus } from '../src/engines/diamond/mods/curseDamage';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(DEFAULT_RUNNER);
const GBA = 0x08000000;
const SITE = 0x0806b93a;
const TRAMP = 0x08107550;
const SLOT = 0x087bc400;
const T = () => DS_TEMPLATES.curseDamage!;
const VANILLA_SITE = 'b88e000480142418'; // ldrh r0,[r7,#0x34]; lsls r0,r0,#16; asrs r0,r0,#18; adds r4,r4,r0
const CALL_SITE = '9bf009fe2418c046'; // bl 0x08107550; adds r4,r4,r0; nop

const curseOn = (params: { mode?: string; percent?: number } = {}): DiamondSettings => {
  let d = setDiamondModEnabled({ enabled: true }, 'curseDamage', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'curseDamage', k, v);
  return d;
};
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [
  range(DS_LAYOUT.sites.curseBonus!),
  range(DS_LAYOUT.trampolines.curse!),
  range(DS_LAYOUT.modules.curseDamage!.rom[0]!),
  range(DS_LAYOUT.modules.header!.rom[0]!),
  range(DS_LAYOUT.modules.credits!.rom[0]!),
];
const hexAt = (rom: Uint8Array, addr: number, len: number) => Buffer.from(rom.subarray(addr - GBA, addr - GBA + len)).toString('hex');
const u32hex = (v: number) => Buffer.from([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24]).toString('hex');
const optsAt = (rom: Uint8Array) => rom[SLOT + CURSE_OPT.percent - GBA]!;
const vanillaBonus = (hp: number) => ((hp << 16) >> 18); // the game's lsls #16; asrs #18

/** A blank 8 MiB image with the bonus site's EXPECT bytes (the trampoline slot is blank: the tests pass the image as
 *  its own clean ROM, so the slot compares equal). */
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(T().expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  return rom;
}

/**
 * Runs Thumb code of `rom` from the bonus site to the instruction after it (site + 8), with r7 = an enemy whose current
 * HP (+0x34) is `hp` and r4 = `hit`. Knows exactly the instructions of the site, the trampoline and cd_bonus (and the
 * game's four), the BIOS divide (SWI 6) included. Returns r4 and r1-r3 (which must be kept).
 */
function runSite(rom: Uint8Array, hp: number, hit: number): { r4: number; kept: number[] } {
  const ENT = 0x02000100;
  const ram = new Map<number, number>();
  ram.set(ENT + 0x34, hp & 0xff);
  ram.set(ENT + 0x35, (hp >> 8) & 0xff);
  const rd8 = (a: number) => (a >= GBA && a < GBA + rom.length ? rom[a - GBA]! : (ram.get(a) ?? 0));
  const rd16 = (a: number) => rd8(a) | (rd8(a + 1) << 8);
  const rd32 = (a: number) => (rd16(a) | (rd16(a + 2) << 16)) >>> 0;
  const wr32 = (a: number, v: number) => [0, 1, 2, 3].forEach((i) => ram.set(a + i, (v >>> (8 * i)) & 0xff));
  const r = new Array<number>(16).fill(0);
  r[1] = 0x1111;
  r[2] = 0x2222;
  r[3] = 0x3333;
  r[4] = hit;
  r[7] = ENT;
  r[13] = 0x03007f00;
  let neg = false;
  let pc = SITE;
  for (let steps = 0; steps < 64; steps++) {
    if (pc === SITE + 8) return { r4: r[4]! | 0, kept: [r[1]!, r[2]!, r[3]!] };
    const op = rd16(pc);
    let next = pc + 2;
    const rd = op & 7;
    const rn = (op >> 3) & 7;
    const setN = (v: number) => (neg = (v | 0) < 0);
    if ((op & 0xf800) === 0x8800) r[rd] = rd16(r[rn]! + ((op >> 6) & 31) * 2); // ldrh rd,[rn,#imm]
    else if ((op & 0xf800) === 0x0000) setN((r[rd] = (r[rn]! << ((op >> 6) & 31)) >>> 0)); // lsls rd,rm,#imm
    else if ((op & 0xf800) === 0x1000) { const s = (op >> 6) & 31 || 32; setN((r[rd] = ((r[rn]! | 0) >> Math.min(s, 31)) >>> 0)); } // asrs
    else if ((op & 0xfe00) === 0x1800) setN((r[rd] = (r[rn]! + r[(op >> 6) & 7]!) >>> 0)); // adds rd,rn,rm
    else if ((op & 0xf800) === 0x2000) setN((r[(op >> 8) & 7] = op & 0xff)); // movs rd,#imm8
    else if ((op & 0xf800) === 0x4800) r[(op >> 8) & 7] = rd32(((pc + 4) & ~3) + (op & 0xff) * 4); // ldr rd,[pc,#imm]
    else if ((op & 0xf800) === 0x7800) r[rd] = rd8(r[rn]! + ((op >> 6) & 31)); // ldrb rd,[rn,#imm]
    else if ((op & 0xffc0) === 0x4340) setN((r[rd] = Math.imul(r[rd]!, r[rn]!) >>> 0)); // muls rd,rm
    else if ((op & 0xff87) === 0x4700) next = r[(op >> 3) & 15]! & ~1; // bx rm (Thumb targets only)
    else if (op === 0x46c0) { /* nop */ }
    else if ((op & 0xfe00) === 0xb400) {
      const regs = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      const vals = [...regs.map((i) => r[i]!), ...(op & 0x100 ? [r[14]!] : [])];
      r[13] -= 4 * vals.length;
      vals.forEach((v, i) => wr32(r[13]! + 4 * i, v));
    } else if ((op & 0xfe00) === 0xbc00) {
      const regs = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      regs.forEach((reg, i) => (r[reg] = rd32(r[13]! + 4 * i)));
      if (op & 0x100) next = rd32(r[13]! + 4 * regs.length) & ~1;
      r[13] += 4 * (regs.length + (op & 0x100 ? 1 : 0));
    } else if ((op & 0xff00) === 0xd400) { if (neg) next = pc + 4 + ((op << 24) >> 23); } // bmi
    else if (op === 0xdf06) { // swi 6: BIOS Div (r0 / r1, rounded toward 0; r1 = remainder, r3 = |quotient|)
      const num = r[0]! | 0;
      const den = r[1]! | 0;
      const q = Math.trunc(num / den);
      r[0] = q >>> 0;
      r[1] = (num - q * den) >>> 0;
      r[3] = Math.abs(q);
    } else if ((op & 0xf800) === 0xf000) { // bl (two halfwords)
      const lo = rd16(pc + 2);
      if ((lo & 0xf800) !== 0xf800) throw new Error(`bad bl at ${pc.toString(16)}`);
      const off = (((op & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + off;
    } else throw new Error(`unexpected opcode ${op.toString(16)} at ${pc.toString(16)}`);
    pc = next;
  }
  throw new Error('the site did not return');
}

const HPS = [0, 1, 3, 4, 5, 99, 100, 101, 440, 999, 1000, 4096, 32767, -1, -3, -4, -100, -32768];

// ------------------------------------------------------------------------------------------------ module
describe('Curse damage: module, templates and registry', () => {
  it('the template: the bonus site as EXPECT, the BL to the trampoline, the trampoline to cd_bonus (scratch r0), the routine in the slot', () => {
    const t = T();
    expect(t.module).toBe('curseDamage');
    expect(t.frameHook).toBeNull();
    expect(t.expect).toEqual({ cursebonus: { site: '0x0806B93A', len: 8, hex: VANILLA_SITE } });
    expect(t.templates.cd_call).toMatchObject({ site: '0x0806B93A', len: 8, holes: 0, hex: CALL_SITE });
    expect(t.templates.cd_tramp).toMatchObject({ site: '0x08107550', len: 8, holes: 1, hex: '00480047{u32(ds:curseDamage.cd_bonus|1)}' });
    expect(t.symbols).toEqual({ cd_opts: '0xC400', cd_bonus: '0xC404' });
    expect(DS_LAYOUT.modules.curseDamage).toMatchObject({ sites: ['curseBonus'], trampolines: ['curse'], hook: null });
    expect(DS_LAYOUT.modules.curseDamage!.rom).toEqual([{ start: SLOT, endExclusive: SLOT + 0x100 }]);
    expect(DS_LAYOUT.modules.curseDamage!.ram).toEqual([]);
    expect(DS_LAYOUT.trampolines.curse).toMatchObject({ start: TRAMP, endExclusive: TRAMP + 8, scratch: 'r0', vanillaCrc32: 0xea835029 });
  });

  it('the asm option block constants equal the TS ones', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/curseDamage/curse.asm'), 'utf8');
    const equ = (name: string) => Number(new RegExp(`^${name}\\s+equ\\s+(0x[0-9A-Fa-f]+)`, 'm').exec(src)![1]);
    expect(equ('CDO_PERCENT')).toBe(CURSE_OPT.percent);
    expect(equ('CDO_SIZE')).toBe(CURSE_OPT.size);
  });

  it('registry: code 28, not a list item, its own switch, Manticore gym target, set 25 % by default, 1-50 %', () => {
    const m = dsMod('curseDamage')!;
    expect(m).toMatchObject({ code: 28, listItem: null, group: 'gear', modules: ['curseDamage'], gymTargets: ['manticore'] });
    expect(m.params.map((p) => p.id)).toEqual(['mode', 'percent']);
    expect(normalizeDiamondSettings(curseOn()).mods.curseDamage).toEqual({ enabled: true, params: { mode: 'fixed', percent: 25 } });
    expect(normalizeDiamondSettings(curseOn({ percent: 99 })).mods.curseDamage.params.percent).toBe(50);
    expect(normalizeDiamondSettings(curseOn({ percent: 0 })).mods.curseDamage.params.percent).toBe(1);
    expect(normalizeDiamondSettings(curseOn({ mode: 'seed' })).mods.curseDamage.params.mode).toBe('seed');
    expect(normalizeDiamondSettings({ enabled: true }).mods.curseDamage.enabled).toBe(false);
  });

  it('the TS model of the bonus is the game\'s at 25 % for every HP', () => {
    for (const hp of HPS) expect(curseBonus(hp, CURSE_VANILLA_PERCENT), String(hp)).toBe(vanillaBonus(hp));
  });
});

// ------------------------------------------------------------------------------------------------ the written code
describe('Curse damage: the written code on a small Thumb model', () => {
  it("the game's site adds HP >> 2", () => {
    const rom = synthetic();
    for (const hp of HPS) expect(runSite(rom, hp, 1000).r4, String(hp)).toBe(1000 + vanillaBonus(hp));
  });

  it('the patched site adds HP * percent / 100 (HP below 0: HP >> 2) and keeps r1-r3, at every tested percentage', () => {
    for (const percent of [1, 2, 7, 24, 26, 33, 40, 49, 50]) {
      const r = diamondLayer.apply(synthetic(), curseOn({ percent }), { seed: 1, cleanRom: synthetic() });
      for (const hp of HPS) {
        const run = runSite(r.rom, hp, 1000);
        expect(run.r4, `${percent} % of ${hp}`).toBe(1000 + curseBonus(hp, percent));
        expect(run.kept).toEqual([0x1111, 0x2222, 0x3333]);
      }
    }
  });

  it("cd_bonus at 25 % adds exactly what the game's code adds", () => {
    const rom = diamondLayer.apply(synthetic(), curseOn({ percent: 40 }), { seed: 1, cleanRom: synthetic() }).rom;
    rom[SLOT + CURSE_OPT.percent - GBA] = 25;
    for (const hp of HPS) expect(runSite(rom, hp, 1000).r4, String(hp)).toBe(1000 + vanillaBonus(hp));
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('Curse damage: engine on a synthetic ROM', () => {
  it('a set percentage: the BL, the trampoline and the option block; nothing outside the allowed ranges', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, curseOn({ percent: 40 }), { seed: 7, cleanRom: rom });
    expect(r.testBuild).toBe(false);
    expect(hexAt(r.rom, SITE, 8)).toBe(CALL_SITE);
    expect(hexAt(r.rom, TRAMP, 8)).toBe('00480047' + u32hex(SLOT + 4 + 1));
    expect(optsAt(r.rom)).toBe(40);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['credits', 'curseDamage', 'header']);
    expect(r.spoiler).toContain('  Curse damage: a Curse hit on a Curse-weak enemy adds 40 % of its current HP (set; the game: 25 %)');
    const core = DS_LAYOUT.modules.core!.rom[0]!;
    expect(r.rom.subarray(core.start - GBA, core.endExclusive - GBA).every((b) => b === 0)).toBe(true);
  });

  it("at 25 % (the default) the site and the trampoline keep the game's bytes", () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, curseOn(), { seed: 7, cleanRom: rom });
    expect(hexAt(r.rom, SITE, 8)).toBe(VANILLA_SITE);
    expect(hexAt(r.rom, TRAMP, 8)).toBe(hexAt(rom, TRAMP, 8));
    expect(optsAt(r.rom)).toBe(0);
    expect(r.spoiler.some((l) => l.includes("adds 25 % of its current HP (set; the game: 25 %), so the ROM keeps the game's quarter"))).toBe(true);
  });

  it('rolled per seed: 1 + the stream curseDamage/percent int(50), the game\'s bytes when it rolls 25', () => {
    let rolled25 = false;
    for (let seed = 1; seed <= 60; seed++) {
      const want = 1 + dsRng('curseDamage/percent', seed).int(50);
      const r = diamondLayer.apply(synthetic(), curseOn({ mode: 'seed', percent: 10 }), { seed, cleanRom: synthetic() });
      expect(r.spoiler.some((l) => l.includes(`adds ${want} % of its current HP (rolled per seed`)), String(seed)).toBe(true);
      if (want === 25) {
        rolled25 = true;
        expect(hexAt(r.rom, SITE, 8)).toBe(VANILLA_SITE);
      } else {
        expect(optsAt(r.rom), String(seed)).toBe(want);
        expect(hexAt(r.rom, SITE, 8)).toBe(CALL_SITE);
      }
    }
    // 60 seeds cover the whole range often enough to meet 25 once; if the stream ever changes, pick a range that does
    expect(rolled25).toBe(true);
  });

  it('the roll is drawn also for a set percentage (the stream never shifts), and a bad percentage is refused', () => {
    const impl = DS_MOD_IMPLS.find((m) => m.id === 'curseDamage')!;
    const calls: string[] = [];
    const api = {
      params: { mode: 'fixed', percent: 30 },
      rng: (sub?: string) => {
        calls.push(String(sub));
        return dsRng(`curseDamage/${sub}`, 1);
      },
      writeAt: () => undefined,
      writeTemplate: () => undefined,
      spoiler: () => undefined,
    };
    impl.apply(api as never);
    expect(calls).toEqual(['percent']);
    expect(() => impl.apply({ ...api, params: { mode: 'fixed', percent: 51 } } as never)).toThrow(DiamondError);
  });

  it('refuses a changed site (SITE_CHANGED) and a changed trampoline slot (TRAMPOLINE_CHANGED); at 25 % neither is checked', () => {
    const site = synthetic();
    site[SITE - GBA + 4] ^= 0x01;
    let err: unknown = null;
    try {
      // with the blank image as the clean ROM, so the trampoline slot compares equal and the site is what fails
      diamondLayer.apply(site, curseOn({ percent: 40 }), { seed: 1, cleanRom: synthetic() });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiamondError);
    expect((err as DiamondError).code).toBe('SITE_CHANGED');
    expect(() => diamondLayer.apply(site, curseOn(), { seed: 1 })).not.toThrow();
    const tramp = synthetic();
    tramp[TRAMP - GBA] ^= 0xff;
    expect(() => diamondLayer.apply(tramp, curseOn({ percent: 40 }), { seed: 1, cleanRom: synthetic() })).toThrow(/trampoline slot 0x08107550/);
  });

  it('the link record: code 28, round trip; the mod off writes no record', () => {
    const s = curseOn({ mode: 'seed', percent: 25 });
    const bytes = diamondLinkBytes(s).dso!;
    const at = bytes.indexOf(28);
    expect([...bytes.subarray(at, at + 5)]).toEqual([28, 3, 1, 1, 50]); // code, length, on, mode 'seed', zigzag(25)
    const enc = encodeDiamondLink(s);
    const back = decodeDiamondLink({ ds: '1', dso: enc.dso, dsdbg: enc.dsdbg });
    expect(back.warnings).toEqual([]);
    expect(normalizeDiamondSettings(back.settings).mods.curseDamage).toEqual({ enabled: true, params: { mode: 'seed', percent: 25 } });
    const off = diamondLinkBytes(setDiamondModEnabled({ enabled: true }, 'legionCorpses', true)).dso!;
    expect(off.includes(28)).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Curse damage on the real ROM (AOS_ROM)', () => {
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
    ds.palette = 'vanilla'; // the preset sets Symphony of the Colors; no palette engine here
    for (const [name, s] of [['CopperSoul2026 + QoL 424242', cs], ['DiamondSoul base (IronSoul + weapon stats, QoL first) 777', ds]] as const) {
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, rom: r.rom, seed: s.fuse.seed });
    }
  }, 600_000);

  it("the EXPECT bytes are the clean ROM's, and the trampoline slot's CRC32 is layout.json's", () => {
    for (const e of Object.values(T().expect)) expect(hexAt(clean, parseInt(e.site, 16), e.len), e.site).toBe(e.hex);
    expect(zlib.crc32(clean.subarray(TRAMP - GBA, TRAMP - GBA + 8)) >>> 0).toBe(DS_LAYOUT.trampolines.curse!.vanillaCrc32);
  });

  it('on the clean ROM: the BL, the trampoline and the slot; only the allowed ranges change', () => {
    const r = diamondLayer.apply(clean, curseOn({ percent: 50 }), { seed: 1, cleanRom: clean });
    expect(hexAt(r.rom, SITE, 8)).toBe(CALL_SITE);
    expect(optsAt(r.rom)).toBe(50);
    for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    for (const hp of [0, 440, 1000, 32767]) expect(runSite(r.rom, hp, 0).r4).toBe(curseBonus(hp, 50));
  });

  it('Fuse and the QoL never write the site or the trampoline; on their outputs the mod changes only its ranges (with and without the clean ROM)', () => {
    for (const b of bases) {
      expect(hexAt(b.rom, SITE, 8), b.name).toBe(VANILLA_SITE);
      expect(hexAt(b.rom, TRAMP, 8), b.name).toBe(hexAt(clean, TRAMP, 8));
      for (const cleanRom of [clean, undefined]) {
        const r = diamondLayer.apply(b.rom, curseOn({ percent: 33 }), { seed: b.seed, cleanRom });
        expect(hexAt(r.rom, SITE, 8)).toBe(CALL_SITE);
        for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${a.toString(16)}`).toBe(true);
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ the emulator
describe.skipIf(!HAVE_EMU)('Curse damage in the headless emulator (tools/emu)', () => {
  it('the same Muramasa-style Curse hit on Manticore (weak to Curse) takes the game\'s 25 % without the mod and 1 / 10 / 40 / 50 % with it, exactly', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/curseDamage-smoke.mjs')).href)) as Any;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-curse-'));
    try {
      const r = await smoke.runCurseDamageSmoke({ out: dir, rom: ROM_PATH });
      expect(r.checks).toEqual({ allRan: true, same: true, exact: true, order: true });
      // the first hit: the same frame and HP on every ROM; each drop follows the game's defence step from one raw hit
      expect(r.facts.hpBefore).toBeGreaterThan(0);
      for (const run of r.runs) expect(run.weakness & 0x80, run.rom).toBe(0x80); // the game recorded a Curse-weakness hit
      expect(r.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
