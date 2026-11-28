// DiamondSoul "Spiral DVD Chaos" (mod chaosDvd, docs/DIAMONDSOUL.md, design 3.4):
//   * one layout for the ROM code (src-asm/diamond/chaosDvd/dvd.asm), the engine (mods/chaosDvd.ts) and the emulator
//     scripts; the template stays in its slot, writes no vanilla site and uses only its own RAM (+ the gym's speed
//     word);
//   * the option block (speed, start direction rolled from the mod's own RNG stream, bounce box, flags) and the spoiler
//     on a synthetic ROM, with one core, Double Chaos and no core;
//   * with AOS_ROM: the clean ROM and the real pipeline (CopperSoul2026 + QoL in both orders, QoL off, Fuse Double
//     Chaos with eye respawn, the door randomizer): only the core, the module's slot, the two core sites, the header,
//     the credit text and the marker table change; the Chaos fight is read correctly from each ROM;
//   * with AOS_ROM and the headless emulator: the core moves, bounces inside the box, can be hit where it is.
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import { dsMod, generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, createDiamondLayer, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import {
  CHAOS_CORE_ROOM,
  DVD_BOUNDS,
  DVD_DIRECTIONS,
  DVD_FLAG,
  DVD_OPT,
  DVD_RAM,
  chaosDvd,
  chaosFightInfo,
  dvdOptionBlock,
  dvdSpeed1616,
} from '../src/engines/diamond/mods/chaosDvd';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const GBA = 0x08000000;
const DS = 0x087b0000;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const dvdOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'chaosDvd', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'chaosDvd', k, v as never);
  return d;
};
const optsAddr = () => DS + parseInt(DS_TEMPLATES.chaosDvd!.symbols.dvd_opts!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(optsAddr() - GBA, optsAddr() - GBA + DVD_OPT.size);

/** Byte ranges DiamondSoul may change with the Chaos mods (plus the marker table, recomputed by the pipeline). */
function allowedRanges(modules: string[], extraSites: string[] = []): [number, number][] {
  const L = DS_LAYOUT;
  return [
    ...['header', 'credits', 'core', ...modules].flatMap((m) => L.modules[m]!.rom.map((r) => [r.start, r.endExclusive] as [number, number])),
    ...['frameHook', 'inputStamp', ...extraSites].map((s) => [L.sites[s]!.start, L.sites[s]!.endExclusive] as [number, number]),
    ...extraSites.filter((s) => L.sites[s]!.trampoline).map((s) => {
      const t = L.trampolines[L.sites[s]!.trampoline!]!;
      return [t.start, t.endExclusive] as [number, number];
    }),
    [L.owned.markers!.start, L.owned.markers!.endExclusive],
  ];
}
function changedOutside(a: Uint8Array, b: Uint8Array, allowed: [number, number][]): string[] {
  const bad: string[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const addr = i + GBA;
    if (!allowed.some(([s, e]) => addr >= s && addr < e)) bad.push(addr.toString(16));
    if (bad.length > 8) break;
  }
  return bad;
}

/** An 8 MiB ROM with only the core's vanilla sites (assembled EXPECT bytes) and a Chaos core room. */
function syntheticRom(cores: number): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  const list = 0x08600000;
  const w16 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255], a - GBA);
  rom.set([list & 255, (list >>> 8) & 255, (list >>> 16) & 255, list >>> 24], CHAOS_CORE_ROOM + 0x14 - GBA);
  // object 07, then the cores (x 120, y 128, uid 1, type 1, id 0x70, var A 1, var B 1)
  rom.set([0, 0, 0, 0, 0, 2, 7, 0, 0, 0, 0, 0], list - GBA);
  for (let i = 0; i < cores; i++) {
    const r = list + 12 * (i + 1);
    w16(r, 120);
    w16(r + 2, 128);
    rom.set([1, 1, 0x70, 1], r + 4 - GBA);
    w16(r + 8, 1);
    w16(r + 10, 1);
  }
  w16(list + 12 * (cores + 1), 0x7fff);
  rom[0x0a4662] = 11; // cmp r0,#11: 12 spikes
  rom.set([0x56, 0x15, 0, 0], 0x0a45a4); // angle step 0x1556
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Spiral DVD Chaos: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/chaosDvd/dvd.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const t = DS_TEMPLATES.chaosDvd!;

  it('dvd.asm constants = DVD_OPT / DVD_FLAG / DVD_RAM; the RAM block is layout.json\'s', () => {
    const opt: Record<string, number> = {
      DO_FLAGS: DVD_OPT.flags, DO_DIR: DVD_OPT.dir, DO_SPEED: DVD_OPT.speed, DO_LEFT: DVD_OPT.left, DO_TOP: DVD_OPT.top,
      DO_RIGHT: DVD_OPT.right, DO_BOTTOM: DVD_OPT.bottom, DO_ROOM: DVD_OPT.room, DO_SIZE: DVD_OPT.size,
      DOF_ON: DVD_FLAG.on, DOF_SPIKES: DVD_FLAG.spikesOnly, DOF_FLASH: DVD_FLAG.flash, DOF_MIRROR: DVD_FLAG.mirror, DOF_TEST: DVD_FLAG.test,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      DR_EPOCH: DVD_RAM.epoch, DR_FLAGS: DVD_RAM.flags, DR_BOUNCES: DVD_RAM.bounces, DR_ENTRY0: DVD_RAM.entry0, DR_ENTRY1: DVD_RAM.entry1,
      DR_SPEED: DVD_RAM.speed, DR_MOVED: DVD_RAM.moved, DR_CORES: DVD_RAM.cores,
    };
    for (const [k, v] of Object.entries(ram)) expect(DVD_RAM.base + eq[k]!, k).toBe(v);
    const block = DS_LAYOUT.modules.chaosDvd!.ram[0]!;
    expect(block.start).toBe(DVD_RAM.base);
    expect(DVD_RAM.cores + 1).toBeLessThanOrEqual(block.endExclusive);
    expect(eq.DR_ENTRY1! - eq.DR_ENTRY0!).toBe(eq.DE_SIZE);
    expect(eq.DVD_GYM_SPEED).toBe(0x20); // gym.asm GR_DVDSPEED (mailbox dvdSpeed)
  });

  it('the template: frame hook 5, one block in its own slot, no vanilla site, only its own RAM and the gym speed word', () => {
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.chaosDvd!.hook, label: 'dvd_frame' });
    expect(Object.keys(t.templates)).toEqual(['dvd_code']);
    expect(t.expect).toEqual({});
    const slot = DS_LAYOUT.modules.chaosDvd!.rom[0]!;
    const code = t.templates.dvd_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(DS + parseInt(t.symbols.dvd_opts!, 16)).toBe(slot.start);
    expect(parseInt(t.symbols.dvd_opts_end!, 16) - parseInt(t.symbols.dvd_opts!, 16)).toBe(DVD_OPT.size);
    const holes = [...code.hex.matchAll(/\{(u32|bl)\(([^)]+)\)\}/g)].map((m) => m[2]!);
    expect(holes.length).toBe(code.holes);
    for (const h of holes) {
      if (h.startsWith('dsram+')) {
        const a = 0x0203f000 + parseInt(h.slice(6), 16);
        const own = a >= DVD_RAM.base && a < DVD_RAM.base + 0x20;
        expect(own || a === 0x0203f0a0, h).toBe(true); // 0x0203F0A0 = gym RAM + 0x20 (mailbox dvdSpeed, read only)
      } else expect(h.startsWith('ds:chaosDvd.') || h.startsWith('ds:core.'), h).toBe(true);
    }
    // the vanilla core update and the core room literal (a fixed address stays literal)
    expect(code.hex).toContain('d56e0a08'); // 0x080A6ED5
  });

  it('speed, direction, box and flags encode as dvd.asm reads them', () => {
    expect(dvdSpeed1616(50)).toBe(0x8000);
    expect(dvdSpeed1616(75)).toBe(0xc000);
    expect(dvdSpeed1616(100)).toBe(0x10000);
    expect(dvdSpeed1616(5)).toBe(3277);
    const b = dvdOptionBlock({ speed: 0x8000, dir: 3, bounds: 'screen', spikesOnly: false, flash: true, mirror: false, test: true });
    expect([...b]).toEqual([
      DVD_FLAG.on | DVD_FLAG.flash | DVD_FLAG.test, 3, 0, 0, 0x00, 0x80, 0, 0, 16, 0, 16, 0, 224, 0, 128, 0, 0xdc, 0x2b, 0x52, 0x08,
    ]);
    const e = dvdOptionBlock({ speed: 0x10000, dir: 0, bounds: 'eyes', spikesOnly: true, flash: false, mirror: true, test: false });
    expect(e[0]).toBe(DVD_FLAG.on | DVD_FLAG.spikesOnly | DVD_FLAG.mirror);
    expect([u16(e, 8), u16(e, 10), u16(e, 12), u16(e, 14)]).toEqual([48, 40, 192, 120]);
    // the boxes keep the 26-px core on screen (240 x 160; the floor line is y 143) and the eye box inside the eyes
    const s = DVD_BOUNDS.screen;
    expect(s.left - 13 >= 0 && s.right + 13 <= 240 && s.top - 13 >= 0 && s.bottom + 13 <= 143).toBe(true);
    const y = DVD_BOUNDS.eyes;
    expect(y.left > 24 && y.right < 216 && y.top >= 40 && y.bottom <= 120).toBe(true);
    expect(DVD_DIRECTIONS).toHaveLength(4);
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Spiral DVD Chaos: the engine on a synthetic ROM', () => {
  const rom = syntheticRom(1);

  it('writes the core, hook 5, its slot, the header and the credit text, and nothing else', () => {
    const r = diamondLayer.apply(rom, dvdOn(), { seed: 7 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['chaosDvd', 'core', 'credits', 'header']);
    expect(changedOutside(rom, r.rom, allowedRanges(['chaosDvd']))).toEqual([]);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 5)).toBe((DS + parseInt(DS_TEMPLATES.chaosDvd!.symbols.dvd_frame!, 16)) | 1);
    for (let i = 0; i < 16; i++) if (i !== 5) expect(u32(r.rom, table + 4 * i), `hook ${i}`).toBe(0);
    // the option block: defaults (0.50 px/frame, the screen box, the whole fight), direction from the mod's own stream
    const dir = dsRng('chaosDvd/direction', 7).int(4);
    expect([...readOpts(r.rom)]).toEqual([...dvdOptionBlock({ speed: 0x8000, dir, bounds: 'screen', spikesOnly: false, flash: false, mirror: false, test: false })]);
    expect(r.testBuild).toBe(false);
    expect(r.spoiler).toContain(
      `  Chaos: Spiral DVD core: drifts 0.50 px/frame on each axis, starting ${DVD_DIRECTIONS[dir]} (rolled per seed), bouncing off the screen edges (core centre x 16-224, y 16-128), the whole fight; spikes: the vanilla 12-spike attack`,
    );
    expect(r.credits).toEqual(['fusecv: Spiral Chaos (Fuse chaos=Spiral), which this builds on']);
    expect(r.warnings).toEqual([]);
  });

  it('the start direction is rolled per seed from its own stream (other mods never change it)', () => {
    const dirs = new Set<number>();
    for (let seed = 0; seed < 40; seed++) {
      const a = diamondLayer.apply(rom, dvdOn(), { seed });
      const b = diamondLayer.apply(rom, setDiamondModEnabled(dvdOn(), 'chaosDesperation', true), { seed });
      expect(readOpts(a.rom)[DVD_OPT.dir]).toBe(readOpts(b.rom)[DVD_OPT.dir]);
      expect(readOpts(a.rom)[DVD_OPT.dir]).toBe(dsRng('chaosDvd/direction', seed).int(4));
      dirs.add(readOpts(a.rom)[DVD_OPT.dir]!);
    }
    expect(dirs.size).toBe(4);
  });

  it('every parameter reaches the option block; test builds let the gym mailbox override the speed', () => {
    const r = diamondLayer.apply(rom, dvdOn({ speed: 100, when: 'spikesOnly', bounds: 'eyes', flash: true, mirrorDouble: true }), { seed: 3 });
    const o = readOpts(r.rom);
    expect(o[0]).toBe(DVD_FLAG.on | DVD_FLAG.spikesOnly | DVD_FLAG.flash | DVD_FLAG.mirror);
    expect(u32(o, DVD_OPT.speed)).toBe(0x10000);
    expect([u16(o, 8), u16(o, 10), u16(o, 12), u16(o, 14)]).toEqual([48, 40, 192, 120]);
    expect(u32(o, DVD_OPT.room)).toBe(CHAOS_CORE_ROOM);
    expect(r.spoiler.some((l) => l.includes('1.00 px/frame') && l.includes('a box inside the four eyes (core centre x 48-192, y 40-120), only while it fires spikes, white flash on each bounce'))).toBe(true);
    expect(r.spoiler).toContain('  Not in effect: Spiral DVD Chaos "mirror image" needs Double Chaos (this ROM has one core).');
    // a test build (the gym's own apply needs boss rooms, which this synthetic ROM does not have: a stand-in)
    const testLayer = createDiamondLayer({ impls: DS_MOD_IMPLS.map((m) => (m.id === 'gym' ? { ...m, apply: () => undefined } : m)) });
    const t = testLayer.apply(rom, setDiamondModEnabled(dvdOn(), 'gym', true), { seed: 3, test: true });
    expect(t.testBuild).toBe(true);
    expect(readOpts(t.rom)[0]! & DVD_FLAG.test).toBe(DVD_FLAG.test);
    expect(t.spoiler.some((l) => l.includes('test build: the gym mailbox dvdSpeed overrides the speed'))).toBe(true);
  });

  it('a fixed start direction (test parameter "start") replaces the roll without shifting the stream', () => {
    expect(dsMod('chaosDvd')!.params.find((p) => p.id === 'start')).toMatchObject({ kind: 'choice', default: 'seed' });
    const written: number[][] = [];
    const lines: string[] = [];
    const api = (params: Record<string, unknown>) =>
      ({
        params: { speed: 50, when: 'wholeFight', bounds: 'screen', flash: false, mirrorDouble: false, ...params },
        input: rom,
        ctx: { seed: 4 },
        testBuild: false,
        rng: (sub?: string) => dsRng(`chaosDvd/${sub}`, 4),
        writeAt: (_m: string, _l: string, _o: number, b: ArrayLike<number>) => written.push([...Array.from(b)]),
        spoiler: (l: string) => lines.push(l),
        warn: () => undefined,
        note: () => undefined,
      }) as Any;
    chaosDvd.apply(api({}));
    chaosDvd.apply(api({ start: 'up-left' }));
    chaosDvd.apply(api({ start: 'seed' }));
    expect(written[0]![DVD_OPT.dir]).toBe(dsRng('chaosDvd/direction', 4).int(4));
    expect(written[1]![DVD_OPT.dir]).toBe(3);
    expect(written[2]![DVD_OPT.dir]).toBe(written[0]![DVD_OPT.dir]);
    expect(lines[1]).toContain('starting up-left (fixed)');
  });

  it('Double Chaos: the cores move together (or in mirror image, test); no core: a warning', () => {
    const two = syntheticRom(2);
    expect(chaosFightInfo(two)).toMatchObject({ cores: 2, spikes: 12, spikeStep: 0x1556 });
    const a = diamondLayer.apply(two, dvdOn(), { seed: 1 });
    expect(a.spoiler.some((l) => l.endsWith('; Double Chaos: both cores move together, stacked'))).toBe(true);
    const b = diamondLayer.apply(two, dvdOn({ mirrorDouble: true }), { seed: 1 });
    expect(b.spoiler.some((l) => l.endsWith('; Double Chaos: the second core moves in mirror image (test)'))).toBe(true);
    const none = diamondLayer.apply(syntheticRom(0), dvdOn(), { seed: 1 });
    expect(none.warnings.some((w) => w.includes('no Chaos core was found in room 11:22'))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Spiral DVD Chaos on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  const qol = createQolEngine();
  const cache = new Map<string, Uint8Array>();

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
  });

  const gen = async (s: CombinedSettings) => {
    const key = sha1(Buffer.from(JSON.stringify(s)));
    let r = cache.get(key);
    if (!r) {
      r = (await generateCombined(clean, s, { fuse, qol }, { identity, diamondTest: true })).rom;
      cache.set(key, r);
    }
    return r;
  };

  it('the clean ROM: the vanilla 12-spike fight; only the allocation changes; the module sits where the engine says', () => {
    expect(chaosFightInfo(clean, { cleanRom: clean })).toEqual({ cores: 1, spikes: 12, spikeStep: 0x1556, eyesRespawn: false });
    const r = diamondLayer.apply(clean, dvdOn(), { seed: 11, cleanRom: clean });
    expect(changedOutside(clean, r.rom, allowedRanges(['chaosDvd']))).toEqual([]);
    // the frame-hook literal now points at the core's dispatcher (vanilla: HPDisplayUpdate)
    expect(u32(clean, 0x043104)).toBe(0x0804306d);
    expect(u32(r.rom, 0x043104)).toBe((DS + parseInt(DS_TEMPLATES.core!.symbols.ds_dispatch!, 16)) | 1);
    expect(r.spoiler.some((l) => l.endsWith('spikes: the vanilla 12-spike attack'))).toBe(true);
  });

  const variants: { name: string; preset: string; order?: CombinedSettings['order']; qol?: boolean; fuse?: Record<string, string>; seed: number; cores: number; spikes: number; eyes: boolean }[] = [
    { name: 'CopperSoul2026 + QoL, Fuse first (area randomizer, dead-end boss shuffle, Spiral)', preset: 'CopperSoul2026', seed: 424242, cores: 1, spikes: 177, eyes: false },
    { name: 'CopperSoul2026 + QoL, QoL first, eyes RespawnFastWeak', preset: 'CopperSoul2026', order: 'qol-then-fuse', fuse: { eyes: 'RespawnFastWeak' }, seed: 777, cores: 1, spikes: 177, eyes: true },
    { name: 'CopperSoul2026 without QoL', preset: 'CopperSoul2026', qol: false, seed: 5, cores: 1, spikes: 177, eyes: false },
    { name: 'Fuse AreaExpert (Double Chaos) + eyes RespawnClassic', preset: 'fuse:AreaExpert', fuse: { eyes: 'RespawnClassic' }, seed: 99, cores: 2, spikes: 12, eyes: true },
    { name: 'Fuse DoorAllBosses (door randomizer)', preset: 'fuse:DoorAllBosses', seed: 9999, cores: 1, spikes: 12, eyes: false },
  ];
  for (const v of variants) {
    it(`${v.name}: only the allocation and the markers change; the fight is read from the ROM`, async () => {
      const s = plainPreset(v.preset);
      s.fuse.seed = v.seed;
      Object.assign(s.fuse.options, v.fuse ?? {});
      if (v.order) s.order = v.order;
      if (v.qol === false) s.qol = null;
      const base = await gen({ ...s, diamond: null });
      const ds = await gen({ ...s, diamond: dvdOn() });
      expect(changedOutside(base, ds, allowedRanges(['chaosDvd']))).toEqual([]);
      expect(chaosFightInfo(base, { cleanRom: clean })).toEqual({ cores: v.cores, spikes: v.spikes, spikeStep: v.spikes === 177 ? 0xaab : 0x1556, eyesRespawn: v.eyes });
      // the module code is the template, the options the defaults; Fuse's Spiral constants are untouched
      const dir = dsRng('chaosDvd/direction', v.seed).int(4);
      expect([...readOpts(ds)]).toEqual([...dvdOptionBlock({ speed: 0x8000, dir, bounds: 'screen', spikesOnly: false, flash: false, mirror: false, test: false })]);
      for (const a of [0x080a45a4, 0x080a45b4, 0x080a460c, 0x080a4662]) expect(ds[a - GBA], a.toString(16)).toBe(base[a - GBA]);
      const res = await generateCombined(clean, { ...s, diamond: dvdOn() }, { fuse, qol }, { identity, diamondTest: true });
      const line = res.spoiler.split('\n').find((l) => l.startsWith('  Chaos: Spiral DVD core'))!;
      expect(line).toContain(v.spikes === 177 ? "spikes: Fuse's Spiral (177 spikes per attack)" : 'spikes: the vanilla 12-spike attack');
      expect(line.includes('Double Chaos: both cores move together, stacked')).toBe(v.cores === 2);
      expect(line.includes('eyes respawn (Fuse)')).toBe(v.eyes);
      expect(res.filename).toMatch(/_\(ds\)\.gba$/);
    });
  }
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Spiral DVD Chaos in the headless emulator (tools/emu)', () => {
  it('the core moves 0.5 px per frame on each axis, bounces inside the screen box, follows the mailbox speed and can be hit', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-dvd-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const d = setDiamondModEnabled(dvdOn(), 'gym', true);
      const r = diamondLayer.apply(clean, d, { seed: 424242, cleanRom: clean, test: true });
      const romFile = path.join(dir, 'chaos-dvd-test.gba');
      fs.writeFileSync(romFile, r.rom);
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/chaosDvd-smoke.mjs')).href)) as Any;
      const rep = await smoke.runDvdSmoke({ rom: romFile, out: dir, frames: 480 });
      expect(rep.error).toBeUndefined();
      expect(rep.checks).toEqual({
        startsAtVanillaSpot: true,
        moved: true,
        stepIsSpeed: true,
        staysInBox: true,
        bouncesOnBothAxes: true,
        ramCountsBounces: true,
        movesExactlyWhenItShould: true,
        mailboxSpeed: true,
        hittableWhereItIs: true,
        noWatchdogEvent: true,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
