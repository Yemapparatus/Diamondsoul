// DiamondSoul "Curse of Scimitar" (mod "scimitarCurse", docs/DIAMONDSOUL-DESIGN.md 3.15; the site owner's request of
// 2026-10-28: while Soma holds the Scimitar he is permanently cursed, with the curse an Ectoplasm gives, until he
// replaces it):
//   * the module (src-asm/diamond/scimitarCurse): frame hook 11, its slot and RAM block, no vanilla site; asm constants
//     = TS; the registry entry (code 29, no parameters, its own switch);
//   * the written hook run on a small Thumb model (calls into the game recorded): the game's curse steps when the
//     Scimitar is held and Soma is not cursed, top-ups by 512 below 64 that keep the timer's low two bits (the MP
//     drain's rhythm), timer 1 when the Scimitar goes, nothing for another weapon, Julius's game, an old epoch;
//     r4-r7 kept;
//   * the engine on a synthetic ROM: the core, hook-table entry 11, the slot, the header and the credits; the link record;
//   * with AOS_ROM: the status table's curse entry is 600 frames / sound 173 (what the model assumes); on the clean ROM
//     and real pipeline outputs only DiamondSoul's ranges and the core's two sites change;
//   * with the emulator: tools/emu/scripts/scimitarCurse-smoke.mjs.
// Nothing derived from the ROM is written anywhere.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import { decodeDiamondLink, diamondLinkBytes, dsMod, encodeDiamondLink, generateCombined, identifyRom, normalizeDiamondSettings, setDiamondModEnabled, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { SCIMITAR_LOW, SCIMITAR_RAM, SCIMITAR_TOPUP, SCIMITAR_WEAPON } from '../src/engines/diamond/mods/scimitarCurse';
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
const DS = 0x087b0000;
const SLOT = 0x087bc500;
const RAM = 0x0203f2e0;
const CORE_STATE = 0x0203f000;
const HOOK = 11;
const STATUS = 0x02013270;
const TIMER = 0x02013274;
const WEAPON = 0x02013268;
const JULIUS = 0x02013266;
const CURSE_ENTRY = 0x080e133c;
const PLAY_SOUND = 0x080d7911;
const DISPLAY_STATUS = 0x080220f9;
/** The USA ROM's status table entry 1 (DSVEdit's AoS ROM Map, 080E1338): the curse lasts 600 frames, sound 173. */
const CURSE_TIME = 600;
const CURSE_SOUND = 173;
const T = () => DS_TEMPLATES.scimitarCurse!;
const dsAddr = (sym: string) => DS + parseInt(sym, 16);
const DS_CALL_R1 = dsAddr(DS_TEMPLATES.core!.symbols.ds_call_r1!);

const scimitarOn = (): DiamondSettings => setDiamondModEnabled({ enabled: true }, 'scimitarCurse', true);
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [
  ...['header', 'credits', 'core', 'scimitarCurse'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(range)),
  range(DS_LAYOUT.sites.frameHook!),
  range(DS_LAYOUT.sites.inputStamp!),
];

/** A blank 8 MiB image with the core's EXPECT bytes and the status table's curse entry (600 frames, sound 173). */
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(DS_TEMPLATES.core!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  rom.set([CURSE_TIME & 255, CURSE_TIME >> 8, CURSE_SOUND, 0], CURSE_ENTRY - GBA);
  return rom;
}

interface Game {
  weapon: number;
  status: number;
  timer: number;
  julius?: number;
  epoch?: number;
  ram?: { epoch?: number; mine?: number; curses?: number; topups?: number; ends?: number };
}

/**
 * Runs the hook (hook-table entry 11 of `rom`) once on a small Thumb model: r1 = the core state, the game's RAM from
 * `g`. Calls through ds_call_r1 are recorded (function, r0) and return at once. Knows exactly the instructions the hook
 * uses. Returns the RAM afterwards, the calls and whether r4-r7 survived.
 */
function runHook(rom: Uint8Array, g: Game) {
  const ram = new Map<number, number>();
  const w8 = (a: number, v: number) => ram.set(a, v & 0xff);
  const w16 = (a: number, v: number) => (w8(a, v), w8(a + 1, v >> 8));
  const w32 = (a: number, v: number) => (w16(a, v), w16(a + 2, v >>> 16));
  w8(WEAPON, g.weapon);
  w8(JULIUS, g.julius ?? 0);
  w16(STATUS, g.status);
  w16(TIMER, g.timer);
  w8(CORE_STATE + 0x05, g.epoch ?? 3);
  const r0 = g.ram ?? {};
  w8(RAM + SCIMITAR_RAM.epoch, r0.epoch ?? g.epoch ?? 3);
  w8(RAM + SCIMITAR_RAM.mine, r0.mine ?? 0);
  w16(RAM + SCIMITAR_RAM.curses, r0.curses ?? 0);
  w16(RAM + SCIMITAR_RAM.topups, r0.topups ?? 0);
  w16(RAM + SCIMITAR_RAM.ends, r0.ends ?? 0);
  const rd8 = (a: number) => (a >= GBA && a < GBA + rom.length ? rom[a - GBA]! : (ram.get(a) ?? 0));
  const rd16 = (a: number) => rd8(a) | (rd8(a + 1) << 8);
  const rd32 = (a: number) => (rd16(a) | (rd16(a + 2) << 16)) >>> 0;
  const entry = rd32(DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) + 4 * HOOK);
  const calls: [number, number][] = [];
  const RET = 0x0bad0000;
  const r = new Array<number>(16).fill(0);
  r[1] = CORE_STATE;
  [r[4], r[5], r[6], r[7]] = [0x44, 0x55, 0x66, 0x77];
  r[13] = 0x03007f00;
  r[14] = RET | 1;
  let N = false, Z = false, C = false, V = false;
  const nz = (v: number) => ((N = (v | 0) < 0), (Z = (v >>> 0) === 0), v >>> 0);
  const sub = (a: number, b: number) => {
    const res = (a - b) >>> 0;
    C = a >>> 0 >= b >>> 0;
    V = (((a ^ b) & (a ^ res)) >>> 31) === 1;
    return nz(res);
  };
  const cond = (c: number) => [Z, !Z, C, !C, N, !N, V, !V, C && !Z, !C || Z, N === V, N !== V, !Z && N === V, Z || N !== V][c]!;
  let pc = entry & ~1;
  for (let steps = 0; steps < 400; steps++) {
    if (pc === RET) {
      return { status: rd16(STATUS), timer: (rd16(TIMER) << 16) >> 16, calls, kept: r[4] === 0x44 && r[5] === 0x55 && r[6] === 0x66 && r[7] === 0x77,
        mine: rd8(RAM + SCIMITAR_RAM.mine), epoch: rd8(RAM + SCIMITAR_RAM.epoch), curses: rd16(RAM + SCIMITAR_RAM.curses), topups: rd16(RAM + SCIMITAR_RAM.topups), ends: rd16(RAM + SCIMITAR_RAM.ends) };
    }
    if (pc === DS_CALL_R1) { // bx r1 into the game: recorded, returns at once
      calls.push([r[1]!, r[0]!]);
      pc = r[14]! & ~1;
      continue;
    }
    const op = rd16(pc);
    let next = pc + 2;
    const rd = op & 7, rn = (op >> 3) & 7, rm = (op >> 6) & 7, imm5 = (op >> 6) & 31, rh = (op >> 8) & 7;
    if ((op & 0xfe00) === 0xb400) { // push
      const vals = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i)).map((i) => r[i]!).concat(op & 0x100 ? [r[14]!] : []);
      r[13] -= 4 * vals.length;
      vals.forEach((v, i) => w32(r[13]! + 4 * i, v));
    } else if ((op & 0xfe00) === 0xbc00) { // pop
      const regs = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      regs.forEach((reg, i) => (r[reg] = rd32(r[13]! + 4 * i)));
      if (op & 0x100) next = rd32(r[13]! + 4 * regs.length) & ~1;
      r[13] += 4 * (regs.length + (op & 0x100 ? 1 : 0));
    } else if ((op & 0xf800) === 0x4800) r[rh] = rd32(((pc + 4) & ~3) + (op & 0xff) * 4); // ldr rd,[pc,#imm]
    else if ((op & 0xf800) === 0x7800) r[rd] = rd8(r[rn]! + imm5); // ldrb
    else if ((op & 0xf800) === 0x7000) w8(r[rn]! + imm5, r[rd]!); // strb
    else if ((op & 0xf800) === 0x8800) r[rd] = rd16(r[rn]! + imm5 * 2); // ldrh
    else if ((op & 0xf800) === 0x8000) w16(r[rn]! + imm5 * 2, r[rd]!); // strh
    else if ((op & 0xfe00) === 0x5e00) r[rd] = ((rd16(r[rn]! + r[rm]!) << 16) >> 16) >>> 0; // ldrsh rd,[rn,rm]
    else if ((op & 0xf800) === 0x2000) r[rh] = nz(op & 0xff); // movs rd,#imm
    else if ((op & 0xf800) === 0x2800) sub(r[rh]!, op & 0xff); // cmp rn,#imm
    else if ((op & 0xf800) === 0x3000) { const a = r[rh]!; r[rh] = nz(a + (op & 0xff)); C = r[rh]! < a; } // adds rd,#imm
    else if ((op & 0xfe00) === 0x1800) r[rd] = nz(r[rn]! + r[rm]!); // adds rd,rn,rm
    else if ((op & 0xffc0) === 0x4280) sub(r[rd]!, r[rn]!); // cmp rn,rm
    else if ((op & 0xffc0) === 0x4200) nz(r[rd]! & r[rn]!); // tst
    else if ((op & 0xffc0) === 0x4300) r[rd] = nz(r[rd]! | r[rn]!); // orrs
    else if ((op & 0xff87) === 0x4700) next = r[(op >> 3) & 15]! & ~1; // bx
    else if ((op & 0xf000) === 0xd000 && (op & 0x0f00) < 0x0e00) { if (cond((op >> 8) & 15)) next = pc + 4 + ((op << 24) >> 23); } // b<cond>
    else if ((op & 0xf800) === 0xe000) next = pc + 4 + ((op << 21) >> 20); // b
    else if ((op & 0xf800) === 0xf000) { // bl
      const lo = rd16(pc + 2);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + ((((op & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
    } else throw new Error(`unexpected opcode ${op.toString(16)} at ${pc.toString(16)}`);
    pc = next;
  }
  throw new Error('the hook did not return');
}

const THE_CURSE: [number, number][] = [[PLAY_SOUND, 0x198], [DISPLAY_STATUS, 1], [PLAY_SOUND, CURSE_SOUND]];

// ------------------------------------------------------------------------------------------------ module
describe('Curse of Scimitar: module, templates and registry', () => {
  it('the template: frame hook 11, the slot and RAM block, no vanilla site or trampoline', () => {
    const t = T();
    expect(t.module).toBe('scimitarCurse');
    expect(t.frameHook).toEqual({ index: HOOK, label: 'cs_frame' });
    expect(t.expect).toEqual({});
    expect(Object.keys(t.templates)).toEqual(['scimitarcurse_code']);
    expect(t.templates.scimitarcurse_code).toMatchObject({ site: 'DS+0xC500' });
    expect(DS_LAYOUT.modules.scimitarCurse).toMatchObject({ hook: HOOK, sites: [], trampolines: [] });
    expect(DS_LAYOUT.modules.scimitarCurse!.rom).toEqual([{ start: SLOT, endExclusive: SLOT + 0x100 }]);
    expect(DS_LAYOUT.modules.scimitarCurse!.ram.map((x) => [x.start, x.endExclusive])).toEqual([[RAM, RAM + SCIMITAR_RAM.size]]);
  });

  it('the asm constants equal the TS ones', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/scimitarCurse/scimitar.asm'), 'utf8');
    const equ = (name: string) => Number(new RegExp(`^${name}\\s+equ\\s+(0x[0-9A-Fa-f]+|\\d+)`, 'm').exec(src)![1]);
    expect(equ('CS_SCIMITAR')).toBe(SCIMITAR_WEAPON);
    expect(equ('CS_LOW')).toBe(SCIMITAR_LOW);
    expect(equ('CS_TOPUP')).toBe(SCIMITAR_TOPUP);
    expect(SCIMITAR_TOPUP % 4).toBe(0); // the curse's MP drain runs when timer & 3 == 0
    for (const [k, v] of [['CSR_EPOCH', SCIMITAR_RAM.epoch], ['CSR_MINE', SCIMITAR_RAM.mine], ['CSR_CURSES', SCIMITAR_RAM.curses], ['CSR_TOPUPS', SCIMITAR_RAM.topups], ['CSR_ENDS', SCIMITAR_RAM.ends]] as const) expect(equ(k), k).toBe(v);
  });

  it('registry: code 29, not a list item, its own switch with no parameters, off by default', () => {
    const m = dsMod('scimitarCurse')!;
    expect(m).toMatchObject({ code: 29, listItem: null, group: 'gear', modules: ['scimitarCurse'], gymTargets: ['creakingSkull'], title: 'Curse of Scimitar' });
    expect(m.params).toEqual([]);
    expect(normalizeDiamondSettings(scimitarOn()).mods.scimitarCurse).toEqual({ enabled: true, params: {} });
    expect(normalizeDiamondSettings({ enabled: true }).mods.scimitarCurse.enabled).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the written hook
describe('Curse of Scimitar: the written hook on a small Thumb model', () => {
  let rom: Uint8Array;
  beforeAll(() => {
    rom = diamondLayer.apply(synthetic(), scimitarOn(), { seed: 1, cleanRom: synthetic() }).rom;
  });

  it("the Scimitar held and Soma not cursed: the game's curse steps (sound, effect, timer 600, the curse's sound), the module holds it", () => {
    const s = runHook(rom, { weapon: SCIMITAR_WEAPON, status: 0, timer: 0 });
    expect(s).toMatchObject({ status: 0x02, timer: CURSE_TIME, mine: 1, curses: 1, kept: true });
    expect(s.calls).toEqual(THE_CURSE);
    // other status bits stay; a curse bit with timer 0 (or below) counts as not cursed
    expect(runHook(rom, { weapon: SCIMITAR_WEAPON, status: 0x01, timer: 0 }).status).toBe(0x03);
    expect(runHook(rom, { weapon: SCIMITAR_WEAPON, status: 0x02, timer: 0 }).calls).toEqual(THE_CURSE);
  });

  it('cursed with time left: nothing; below 64: +512, the low two bits kept (the MP drain\'s rhythm)', () => {
    const quiet = runHook(rom, { weapon: SCIMITAR_WEAPON, status: 0x02, timer: 64 });
    expect(quiet).toMatchObject({ timer: 64, mine: 1, topups: 0, curses: 0 });
    expect(quiet.calls).toEqual([]);
    for (const t of [63, 40, 3, 2, 1]) {
      const s = runHook(rom, { weapon: SCIMITAR_WEAPON, status: 0x02, timer: t });
      expect(s.timer, String(t)).toBe(t + SCIMITAR_TOPUP);
      expect(s.timer & 3, String(t)).toBe(t & 3);
      expect(s).toMatchObject({ topups: 1, mine: 1, status: 0x02 });
      expect(s.calls).toEqual([]);
    }
  });

  it('the Scimitar gone after the module held the curse: timer 1 (the game ends it next frame); otherwise nothing', () => {
    const end = runHook(rom, { weapon: 0, status: 0x02, timer: 300, ram: { mine: 1 } });
    expect(end).toMatchObject({ timer: 1, status: 0x02, mine: 0, ends: 1, kept: true });
    expect(end.calls).toEqual([]);
    // not held by the module (an enemy's curse): untouched
    expect(runHook(rom, { weapon: 0, status: 0x02, timer: 300 })).toMatchObject({ timer: 300, ends: 0 });
    // already ending, or already cured
    expect(runHook(rom, { weapon: 0, status: 0x02, timer: 1, ram: { mine: 1 } })).toMatchObject({ timer: 1, ends: 0, mine: 0 });
    expect(runHook(rom, { weapon: 0, status: 0x00, timer: 0, ram: { mine: 1 } })).toMatchObject({ timer: 0, ends: 0, mine: 0 });
    // an old epoch (a load, a soft reset): the curse is not the module's any more
    expect(runHook(rom, { weapon: 0, status: 0x02, timer: 300, epoch: 4, ram: { mine: 1, epoch: 3 } })).toMatchObject({ timer: 300, ends: 0, mine: 0, epoch: 4 });
  });

  it("another weapon, or Julius's game: nothing at all", () => {
    for (const weapon of [0x00, 0x12, 0x14, 0x21]) {
      const s = runHook(rom, { weapon, status: 0, timer: 0 });
      expect(s, String(weapon)).toMatchObject({ status: 0, timer: 0, mine: 0, curses: 0 });
      expect(s.calls).toEqual([]);
    }
    expect(runHook(rom, { weapon: SCIMITAR_WEAPON, julius: 1, status: 0, timer: 0 })).toMatchObject({ status: 0, curses: 0 });
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('Curse of Scimitar: engine on a synthetic ROM', () => {
  it('writes the core, hook-table entry 11, the slot, the header and the credits; the spoiler line', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, scimitarOn(), { seed: 7, cleanRom: rom });
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'scimitarCurse']);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16);
    expect(Buffer.from(r.rom.subarray(table + 4 * HOOK - GBA, table + 4 * HOOK + 4 - GBA)).readUInt32LE(0)).toBe(dsAddr(T().symbols.cs_frame!) | 1);
    expect(r.spoiler.some((l) => l.startsWith('  Curse of Scimitar: while Soma holds the Scimitar he is cursed'))).toBe(true);
  });

  it('the link record: code 29, length 1 (the on flag), round trip', () => {
    const bytes = diamondLinkBytes(scimitarOn()).dso!;
    const at = bytes.indexOf(29);
    expect([...bytes.subarray(at, at + 3)]).toEqual([29, 1, 1]);
    const enc = encodeDiamondLink(scimitarOn());
    const back = decodeDiamondLink({ ds: '1', dso: enc.dso, dsdbg: enc.dsdbg });
    expect(back.warnings).toEqual([]);
    expect(normalizeDiamondSettings(back.settings).mods.scimitarCurse).toEqual({ enabled: true, params: {} });
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Curse of Scimitar on the real ROM (AOS_ROM)', () => {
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

  it("the status table's curse entry is 600 frames and sound 173, as the model assumes", () => {
    expect(clean[CURSE_ENTRY - GBA]! | (clean[CURSE_ENTRY - GBA + 1]! << 8)).toBe(CURSE_TIME);
    expect(clean[CURSE_ENTRY - GBA + 2]).toBe(CURSE_SOUND);
  });

  it("on the clean ROM and on real pipeline outputs only DiamondSoul's ranges and the core's two sites change; the hook runs as on the model", () => {
    const r = diamondLayer.apply(clean, scimitarOn(), { seed: 1, cleanRom: clean });
    for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    expect(runHook(r.rom, { weapon: SCIMITAR_WEAPON, status: 0, timer: 0 }).calls).toEqual(THE_CURSE);
    for (const b of bases) {
      const o = diamondLayer.apply(b.rom, scimitarOn(), { seed: b.seed, cleanRom: clean });
      for (const a of diff(b.rom, o.rom)) expect(inside(a, ALLOWED), `${b.name} ${a.toString(16)}`).toBe(true);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the emulator
describe.skipIf(!HAVE_EMU)('Curse of Scimitar in the headless emulator (tools/emu)', () => {
  it('the Scimitar equipped: cursed at once, for good (top-ups, the MP drain every fourth frame), an Uncurse undone; replaced: the curse ends; without the mod: never', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/scimitarCurse-smoke.mjs')).href)) as Any;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-scimitar-'));
    try {
      const r = await smoke.runScimitarCurseSmoke({ out: dir, rom: ROM_PATH });
      const [mod, control] = r.runs;
      expect(mod.checks).toEqual({ curse: true, rhythm: true, lasts: true, uncurse: true, replace: true });
      expect(mod.facts.drainGaps).toEqual([4]);
      expect(control.checks).toEqual({ control: true });
      expect(r.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
