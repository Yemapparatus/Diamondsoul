// DiamondSoul "Desperation snake" (mod chaosDesperation, docs/DIAMONDSOUL.md, design 3.3):
//   * one layout for the ROM code (src-asm/diamond/chaosDesperation/desperation.asm), the engine
//     (mods/chaosDesperation.ts) and the emulator scripts; the templates: the code in its own slot, the v2 heap-call
//     site with its EXPECT (bl 0x0806C2CC) and the trampoline to the static-block allocator;
//   * the option block and the spoiler / "Not in effect" notes on a synthetic ROM (one core, Double Chaos, two extra
//     snakes); v1 never touches a vanilla byte, v2 writes exactly the site and the trampoline;
//   * with AOS_ROM: the clean ROM (EXPECT and trampoline checks pass) and the real pipeline (CopperSoul2026 + QoL in
//     both orders, QoL off, Fuse Double Chaos with eye respawn, the door randomizer; both Chaos mods together): only
//     the allocation and the marker table change; an IPS-style change at the v2 site stops generation only in v2;
//   * with AOS_ROM and the headless emulator: below the threshold a second snake appears exactly once, it dies with
//     the core and the ending starts.
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import { CombinedPipelineError, generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes, instantiateTemplate, makeResolver } from '../src/engines/diamond/index';
import {
  DESP_CUE_SOUND,
  DESP_FLAG,
  DESP_HEAP,
  DESP_OPT,
  DESP_RAM,
  DESP_RESULT,
  DESP_SPAWN_GAP,
  despHeapFree,
  despOptionBlock,
} from '../src/engines/diamond/mods/chaosDesperation';
import { CHAOS_CORE_ROOM, chaosFightInfo } from '../src/engines/diamond/mods/chaosDvd';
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
const SITE = 0x080a57f4;
const TRAMP = 0x081075b0;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const despOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'chaosDesperation', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'chaosDesperation', k, v as never);
  return d;
};
const optsAddr = () => DS + parseInt(DS_TEMPLATES.chaosDesperation!.symbols.desp_opts!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(optsAddr() - GBA, optsAddr() - GBA + DESP_OPT.size);
/** Target of a Thumb BL (two halfwords) at `at`. */
function blTarget(b: Uint8Array, o: number, at: number): number {
  const h1 = u16(b, o);
  const h2 = u16(b, o + 2);
  return (at + 4 + ((((h1 & 0x7ff) << 21) >> 9) | ((h2 & 0x7ff) << 1))) >>> 0;
}

function allowedRanges(modules: string[], v2 = false): [number, number][] {
  const L = DS_LAYOUT;
  const r: [number, number][] = [
    ...['header', 'credits', 'core', ...modules].flatMap((m) => L.modules[m]!.rom.map((x) => [x.start, x.endExclusive] as [number, number])),
    ...['frameHook', 'inputStamp'].map((s) => [L.sites[s]!.start, L.sites[s]!.endExclusive] as [number, number]),
    [L.owned.markers!.start, L.owned.markers!.endExclusive],
  ];
  if (v2) r.push([L.sites.snakeHeapCall!.start, L.sites.snakeHeapCall!.endExclusive], [L.trampolines.snakeHeap!.start, L.trampolines.snakeHeap!.endExclusive]);
  return r;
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

/** An 8 MiB ROM with the core's and the v2 site's vanilla instructions (assembled EXPECT bytes) and a core room. */
function syntheticRom(cores: number): Uint8Array {
  const rom = new Uint8Array(0x800000);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
  rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
  rom.set(hexBytes(DS_TEMPLATES.chaosDesperation!.expect.snakeheapcall!.hex), SITE - GBA);
  const list = 0x08600000;
  const w16 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255], a - GBA);
  rom.set([list & 255, (list >>> 8) & 255, (list >>> 16) & 255, list >>> 24], CHAOS_CORE_ROOM + 0x14 - GBA);
  for (let i = 0; i < cores; i++) {
    const r = list + 12 * i;
    w16(r, 120);
    w16(r + 2, 128);
    rom.set([1, 1, 0x70, 1], r + 4 - GBA);
    w16(r + 8, 1);
    w16(r + 10, 1);
  }
  w16(list + 12 * cores, 0x7fff);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Desperation snake: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/chaosDesperation/desperation.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const t = DS_TEMPLATES.chaosDesperation!;

  it('desperation.asm constants = DESP_OPT / DESP_FLAG / DESP_RAM; the RAM blocks are layout.json\'s', () => {
    const opt: Record<string, number> = {
      DP_FLAGS: DESP_OPT.flags, DP_HEADS: DESP_OPT.heads, DP_THRESH: DESP_OPT.threshold, DP_SOUND: DESP_OPT.sound, DP_GAP: DESP_OPT.gap,
      DP_DX: DESP_OPT.dx, DP_DY: DESP_OPT.dy, DP_ROOM: DESP_OPT.room, DP_SIZE: DESP_OPT.size, DPF_ON: DESP_FLAG.on, DPF_STATIC: DESP_FLAG.staticBuffer,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      DR_EPOCH: DESP_RAM.epoch, DR_LAST: DESP_RAM.last, DR_SPAWNS: DESP_RAM.spawns, DR_ARMED: DESP_RAM.armed, DR_LASTF: DESP_RAM.lastFrame,
      DR_HEAPMAX: DESP_RAM.heapMax, DR_FREEAFF: DESP_RAM.freeMatrices, DR_FREEPART: DESP_RAM.freeParticles, DR_FREEROOM: DESP_RAM.freeRoomSlots,
      DR_HEADS: DESP_RAM.heads, DR_STATIC: DESP_RAM.staticUses, DR_CORE: DESP_RAM.core, DR_HP: DESP_RAM.hp,
    };
    for (const [k, v] of Object.entries(ram)) expect(DESP_RAM.base + eq[k]!, k).toBe(v);
    const [block, v2] = DS_LAYOUT.modules.chaosDesperation!.ram;
    expect(block!.start).toBe(DESP_RAM.base);
    expect(DESP_RAM.hp + 2).toBeLessThanOrEqual(block!.endExclusive);
    expect(v2!.start).toBe(DESP_RAM.staticBlock);
    expect(v2!.endExclusive - v2!.start).toBe(4 + 4 * eq.DSP_STATIC_WORDS!); // header + the snake's 180 words
    expect(eq.DSP_SNAKE_WORDS).toBe(DESP_HEAP.snake - 1);
    expect(DESP_RESULT).toHaveLength(7);
  });

  it('the templates: code in its own slot (frame hook 8); v2 = bl to the trampoline at the EXPECTed heap call, trampoline -> desp_heap_alloc', () => {
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.chaosDesperation!.hook, label: 'desp_frame' });
    expect(Object.keys(t.templates).sort()).toEqual(['desp_code', 'desp_heapcall', 'desp_tramp']);
    const slot = DS_LAYOUT.modules.chaosDesperation!.rom[0]!;
    const code = t.templates.desp_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.desp_opts_end!, 16) - parseInt(t.symbols.desp_opts!, 16)).toBe(DESP_OPT.size);
    // every RAM hole '{u32(dsram+0x...)}' (before the 2026-10-19 verifier fix the regex lacked the 0x and matched none)
    const ramHoles = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)];
    expect(ramHoles.length).toBeGreaterThan(0);
    for (const m of ramHoles) {
      const a = 0x0203f000 + parseInt(m[1]!, 16);
      expect((a >= DESP_RAM.base && a < DESP_RAM.base + 0x20) || (a >= DESP_RAM.staticBlock && a < DESP_RAM.staticBlock + 0x2d4), a.toString(16)).toBe(true);
    }
    // the EXPECT is the vanilla call bl 0x0806C2CC at 0x080A57F4 (assembled from the mnemonic)
    const e = t.expect.snakeheapcall!;
    expect(parseInt(e.site, 16)).toBe(SITE);
    expect(blTarget(hexBytes(e.hex), 0, SITE)).toBe(0x0806c2cc);
    expect(DS_LAYOUT.sites.snakeHeapCall!.start).toBe(SITE);
    // the patch: bl 0x081075B0; the trampoline: ldr r3,[pc,#0] / bx r3 / .word desp_heap_alloc|1 (scratch r3, layout.json)
    const call = t.templates.desp_heapcall!;
    expect(parseInt(call.site, 16)).toBe(SITE);
    expect(blTarget(hexBytes(call.hex), 0, SITE)).toBe(TRAMP);
    expect(DS_LAYOUT.trampolines.snakeHeap).toMatchObject({ start: TRAMP, scratch: 'r3' });
    const tr = t.templates.desp_tramp!;
    expect(parseInt(tr.site, 16)).toBe(TRAMP);
    expect(tr.hex).toBe('004b1847{u32(ds:chaosDesperation.desp_heap_alloc|1)}');
    const resolve = makeResolver({ chaosDesperation: t.symbols }, { rom: DS, ram: 0x0203f000 });
    expect(u32(instantiateTemplate(tr.hex, TRAMP, resolve), 4)).toBe((DS + parseInt(t.symbols.desp_heap_alloc!, 16)) | 1);
  });

  it('the option block and the heap arithmetic of design 3.3 / chaos.md 4.3-4.4', () => {
    const b = despOptionBlock({ threshold: 500, extraSnakes: 1, sound: DESP_CUE_SOUND, staticBuffer: false });
    expect([...b]).toEqual([DESP_FLAG.on, 2, 0xf4, 0x01, 0x77, 0, DESP_SPAWN_GAP, 0, 0, 0, 0, 0, 0xdc, 0x2b, 0x52, 0x08]);
    const c = despOptionBlock({ threshold: 2950, extraSnakes: 2, sound: 0, staticBuffer: true });
    expect(c[0]).toBe(DESP_FLAG.on | DESP_FLAG.staticBuffer);
    expect(c[1]).toBe(3);
    expect(u16(c, 2)).toBe(2950);
    expect(u16(c, 4)).toBe(0);
    expect(despHeapFree(1)).toBe(319);
    expect(despHeapFree(1, 1)).toBe(138);
    expect(despHeapFree(2)).toBe(127);
    expect(despHeapFree(1)).toBeGreaterThanOrEqual(DESP_HEAP.need);
    expect(despHeapFree(1, 1)).toBeLessThan(DESP_HEAP.need);
    expect(despHeapFree(2)).toBeLessThan(DESP_HEAP.need);
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Desperation snake: the engine on a synthetic ROM', () => {
  it('v1 writes the core, hook 8, its slot, the header and the credit text; no vanilla byte of the Chaos code', () => {
    const rom = syntheticRom(1);
    const r = diamondLayer.apply(rom, despOn(), { seed: 3 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['chaosDesperation', 'core', 'credits', 'header']);
    expect(changedOutside(rom, r.rom, allowedRanges(['chaosDesperation']))).toEqual([]);
    expect(r.rom.slice(SITE - GBA, SITE - GBA + 4)).toEqual(rom.slice(SITE - GBA, SITE - GBA + 4));
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 8)).toBe((DS + parseInt(DS_TEMPLATES.chaosDesperation!.symbols.desp_frame!, 16)) | 1);
    expect([...readOpts(r.rom)]).toEqual([...despOptionBlock({ threshold: 500, extraSnakes: 1, sound: DESP_CUE_SOUND, staticBuffer: false })]);
    expect(r.spoiler).toContain('  Chaos: desperation snake: below 500 core HP (of 3000) 1 extra bone snake joins with a sound cue; it dies with the core');
    expect(r.spoiler.some((l) => l.includes('Not in effect'))).toBe(false);
    expect(r.credits).toEqual(['fusecv: the desperation-snake idea (our own code)']);
  });

  it('v2 (staticBuffer, test) writes exactly the heap-call site and the trampoline in addition', () => {
    const rom = syntheticRom(1);
    const r = diamondLayer.apply(rom, despOn({ doubleChaos: 'staticBuffer', extraSnakes: 2, cue: false, threshold: 1000 }), { seed: 3, cleanRom: rom });
    expect(changedOutside(rom, r.rom, allowedRanges(['chaosDesperation'], true))).toEqual([]);
    expect(blTarget(r.rom, SITE - GBA, SITE)).toBe(TRAMP);
    expect(u32(r.rom, TRAMP - GBA)).toBe(0x47184b00);
    expect(u32(r.rom, TRAMP - GBA + 4)).toBe((DS + parseInt(DS_TEMPLATES.chaosDesperation!.symbols.desp_heap_alloc!, 16)) | 1);
    expect([...readOpts(r.rom)]).toEqual([...despOptionBlock({ threshold: 1000, extraSnakes: 2, sound: 0, staticBuffer: true })]);
    expect(r.spoiler.some((l) => l.includes('below 1000 core HP (of 3000) 2 extra bone snakes join, 120 frames apart, no sound cue') && l.endsWith('reserved memory block for a snake the game has no room for (test)'))).toBe(true);
    expect(r.writes.some((w) => w.start === SITE && w.owner === 'chaosDesperation')).toBe(true);
    expect(r.writes.some((w) => w.start === TRAMP && w.owner === 'chaosDesperation')).toBe(true);
  });

  it('notes: Double Chaos (no memory, v1), a second extra snake without the reserved block, no core', () => {
    const two = syntheticRom(2);
    expect(chaosFightInfo(two).cores).toBe(2);
    const a = diamondLayer.apply(two, despOn(), { seed: 1 });
    expect(a.spoiler).toContain(
      `  Not in effect: desperation snake with Double Chaos (two cores and their snakes leave 127 words of the game's work memory, a snake needs 182; the test option "reserved memory block" would lend it one)`,
    );
    const b = diamondLayer.apply(syntheticRom(1), despOn({ extraSnakes: 2 }), { seed: 1 });
    expect(b.spoiler.some((l) => l.startsWith('  Not in effect: the second extra desperation snake (after the first, 138 words'))).toBe(true);
    const c = diamondLayer.apply(two, despOn({ doubleChaos: 'staticBuffer' }), { seed: 1, cleanRom: two }); // the synthetic ROM stands for the clean one (trampoline check)
    expect(c.spoiler.some((l) => l.includes('Not in effect'))).toBe(false);
    const none = diamondLayer.apply(syntheticRom(0), despOn(), { seed: 1 });
    expect(none.warnings.some((w) => w.includes('no Chaos core was found in room 11:22'))).toBe(true);
  });

  it('v2 refuses a ROM whose heap call was changed (EXPECT), v1 does not touch it', () => {
    const rom = syntheticRom(1);
    rom.set([0, 0xbd, 0, 0xbd], SITE - GBA);
    expect(() => diamondLayer.apply(rom, despOn({ doubleChaos: 'staticBuffer' }), { seed: 1 })).toThrow(DiamondError);
    try {
      diamondLayer.apply(rom, despOn({ doubleChaos: 'staticBuffer' }), { seed: 1 });
    } catch (e) {
      expect((e as DiamondError).code).toBe('SITE_CHANGED');
      expect((e as DiamondError).address).toBe(SITE);
    }
    expect(() => diamondLayer.apply(rom, despOn(), { seed: 1 })).not.toThrow();
    // a trampoline slot that differs from the clean ROM is refused too
    const clean = syntheticRom(1);
    const tampered = syntheticRom(1);
    tampered[TRAMP - GBA] = 0x55;
    expect(() => diamondLayer.apply(tampered, despOn({ doubleChaos: 'staticBuffer' }), { seed: 1, cleanRom: clean })).toThrow(/trampoline slot 0x081075B0/);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Desperation snake on the real ROM (AOS_ROM)', () => {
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

  it('the clean ROM: EXPECT and trampoline checks pass; v1 changes only the allocation, v2 also the call and the trampoline', () => {
    // the assembled EXPECT equals the clean ROM's bytes at the v2 site
    expect([...clean.slice(SITE - GBA, SITE - GBA + 4)]).toEqual([...hexBytes(DS_TEMPLATES.chaosDesperation!.expect.snakeheapcall!.hex)]);
    const v1 = diamondLayer.apply(clean, despOn(), { seed: 2, cleanRom: clean });
    expect(changedOutside(clean, v1.rom, allowedRanges(['chaosDesperation']))).toEqual([]);
    expect(v1.rom.slice(TRAMP - GBA, TRAMP - GBA + 8)).toEqual(clean.slice(TRAMP - GBA, TRAMP - GBA + 8));
    const v2 = diamondLayer.apply(clean, despOn({ doubleChaos: 'staticBuffer' }), { seed: 2, cleanRom: clean });
    expect(changedOutside(clean, v2.rom, allowedRanges(['chaosDesperation'], true))).toEqual([]);
    expect(blTarget(v2.rom, SITE - GBA, SITE)).toBe(TRAMP);
    // both Chaos mods together: still only their allocation
    const both = diamondLayer.apply(clean, setDiamondModEnabled(despOn(), 'chaosDvd', true), { seed: 2, cleanRom: clean });
    expect(changedOutside(clean, both.rom, allowedRanges(['chaosDesperation', 'chaosDvd']))).toEqual([]);
  });

  const variants: { name: string; preset: string; order?: CombinedSettings['order']; qol?: boolean; fuse?: Record<string, string>; seed: number; cores: number }[] = [
    { name: 'CopperSoul2026 + QoL, Fuse first (area randomizer, dead-end boss shuffle, Spiral)', preset: 'CopperSoul2026', seed: 424242, cores: 1 },
    { name: 'CopperSoul2026 + QoL, QoL first, eyes RespawnFastWeak', preset: 'CopperSoul2026', order: 'qol-then-fuse', fuse: { eyes: 'RespawnFastWeak' }, seed: 777, cores: 1 },
    { name: 'CopperSoul2026 without QoL', preset: 'CopperSoul2026', qol: false, seed: 5, cores: 1 },
    { name: 'Fuse AreaExpert (Double Chaos) + eyes RespawnClassic', preset: 'fuse:AreaExpert', fuse: { eyes: 'RespawnClassic' }, seed: 99, cores: 2 },
    { name: 'Fuse DoorAllBosses (door randomizer)', preset: 'fuse:DoorAllBosses', seed: 9999, cores: 1 },
  ];
  for (const v of variants) {
    it(`${v.name}: v1, v2 and both Chaos mods change only their allocation and the markers`, async () => {
      const s = plainPreset(v.preset);
      s.fuse.seed = v.seed;
      Object.assign(s.fuse.options, v.fuse ?? {});
      if (v.order) s.order = v.order;
      if (v.qol === false) s.qol = null;
      const base = await gen({ ...s, diamond: null });
      expect(chaosFightInfo(base).cores).toBe(v.cores);
      const v1 = await gen({ ...s, diamond: despOn() });
      expect(changedOutside(base, v1, allowedRanges(['chaosDesperation']))).toEqual([]);
      expect([...readOpts(v1)]).toEqual([...despOptionBlock({ threshold: 500, extraSnakes: 1, sound: DESP_CUE_SOUND, staticBuffer: false })]);
      expect(v1.slice(SITE - GBA, SITE - GBA + 4)).toEqual(base.slice(SITE - GBA, SITE - GBA + 4));
      const v2 = await gen({ ...s, diamond: despOn({ doubleChaos: 'staticBuffer' }) });
      expect(changedOutside(base, v2, allowedRanges(['chaosDesperation'], true))).toEqual([]);
      expect(blTarget(v2, SITE - GBA, SITE)).toBe(TRAMP);
      const both = await gen({ ...s, diamond: setDiamondModEnabled(despOn(), 'chaosDvd', true) });
      expect(changedOutside(base, both, allowedRanges(['chaosDesperation', 'chaosDvd']))).toEqual([]);
      const res = await generateCombined(clean, { ...s, diamond: despOn() }, { fuse, qol }, { identity, diamondTest: true });
      const lines = res.spoiler.split('\n');
      expect(lines).toContain('  Chaos: desperation snake: below 500 core HP (of 3000) 1 extra bone snake joins with a sound cue; it dies with the core');
      expect(lines.some((l) => l.startsWith('  Not in effect: desperation snake with Double Chaos'))).toBe(v.cores === 2);
    });
  }

  it('the pipeline turns a changed heap call into DIAMOND_PRECHECK (v2 only)', async () => {
    const s = plainPreset('fuse:Normal');
    s.fuse.seed = 1;
    // an "After" IPS patch that rewrites the v2 site (bl -> two nops)
    const ips = new Uint8Array([...Buffer.from('PATCH'), 0x0a, 0x57, 0xf4, 0x00, 0x04, 0xc0, 0x46, 0xc0, 0x46, ...Buffer.from('EOF')]);
    s.patches = { mode: 'ips', before: [], after: [{ name: 'heap.ips', bytes: ips }] };
    let err: unknown = null;
    try {
      await generateCombined(clean, { ...s, diamond: despOn({ doubleChaos: 'staticBuffer' }) }, { fuse, qol }, { identity, diamondTest: true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CombinedPipelineError);
    expect((err as Any).code).toBe('DIAMOND_PRECHECK');
    const ok = await generateCombined(clean, { ...s, diamond: despOn() }, { fuse, qol }, { identity, diamondTest: true });
    expect(ok.filename).toMatch(/_\(ds\)\.gba$/);
  });
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Desperation snake in the headless emulator (tools/emu)', () => {
  it('below the threshold a second bone snake appears exactly once; it dies with the core and the ending starts', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-desp-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const d = setDiamondModEnabled(despOn(), 'gym', true);
      const r = diamondLayer.apply(clean, d, { seed: 424242, cleanRom: clean, test: true });
      const romFile = path.join(dir, 'chaos-desp-test.gba');
      fs.writeFileSync(romFile, r.rom);
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/chaosDesperation-smoke.mjs')).href)) as Any;
      const rep = await smoke.runDesperationSmoke({ rom: romFile, out: dir });
      expect(rep.error).toBeUndefined();
      expect(rep.checks).toEqual({
        oneVanillaSnakePerCore: true,
        testHpIsThresholdPlus50: true,
        nothingAboveThreshold: true,
        extraSnakesAsExpected: true,
        reservedBlockOnlyWhenNeeded: true,
        exactlyOnce: true,
        killedByHit: true,
        snakesDieWithCore: true,
        endingStarts: true,
        slotsUnderLimits: true,
        noWatchdogEvent: true,
      });
      expect(rep.belowThreshold.desp).toMatchObject({ spawns: 1, heapMax: 319, staticUses: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
