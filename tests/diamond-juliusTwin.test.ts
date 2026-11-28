// DiamondSoul "Second Julius" (mod juliusTwin, docs/DIAMONDSOUL-DESIGN.md 3.10):
//   * one layout for the ROM code (src-asm/diamond/juliusTwin/julius_twin.asm), the engine (mods/juliusTwin.ts) and
//     the emulator scripts (tools/emu/scripts/juliusTwin-smoke.mjs); the template: frame hook 4, code and option
//     block in its own slot, no vanilla site (entity fields only), our own code;
//   * the registry entry (2026-10-20: the twin defaults to a fixed 500 HP again, the user's decision; the share of
//     Julius's HP stays a mode, and every link keeps the mode it carries), the option block (twin and refill modes,
//     absolute threshold, the twin HP worked out from the share or the fixed HP, the fixed tuning with the page
//     multiplexer) and the spoiler line;
//   * the page multiplexer for the shared body graphics (julius_twin.asm header "Graphics"): its RAM block, its calls
//     and constants;
//   * Grand Cross (2026-10-22, the user's request; julius_twin.asm header "Grand Cross"): the twin gets Julius's
//     "cast" bit (+0x14 bit 3) at its spawn and never casts; it does not come while Julius's own cast runs (state 8)
//     or is due (his bit clear, HP below the option block's line = floor(his HP / 3)); the spoiler says so;
//   * the engine on a synthetic ROM: only the core, the module's slot, hook 4, the two core sites, the header and
//     the credits; refusal of a ROM whose Julius was changed; deterministic, nothing rolled;
//   * with AOS_ROM: Julius's entry in the clean ROM and in real pipeline outputs (CopperSoul2026 + QoL in both orders
//     = area randomizer + dead-end boss shuffle, CopperSoul2026 without QoL, Fuse DoorAllBosses = door randomizer):
//     the mod changes only its ranges and never a byte Fuse or the QoL changed; DiamondSoul on with this mod off
//     changes nothing; generateCombined names the file _(ds) and prints the spoiler line;
//   * with AOS_ROM and the headless emulator: the twin appears once at the threshold on the far side, the real Julius
//     is held at 1 HP while it stands, the twin falls without EXP, gear or music change, then the vanilla defeat
//     (tools/emu/scripts/juliusTwin-smoke.mjs); both Juliuses are drawn from the right tiles, tile-exact against the
//     ROM pages, with the same gameplay as without the multiplexer (tools/emu/scripts/juliusTwin-gfx.mjs; the full
//     matrix of ROMs is a manual run, see docs).
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import {
  MARKER_TABLE,
  MARKER_TABLE_LEN,
  decodeDiamondLink,
  diamondLinkBytes,
  dsMod,
  encodeQolBytes,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes, instantiateTemplate, makeResolver } from '../src/engines/diamond/index';
import {
  JT_FLAG,
  JT_MUX_RAM,
  JT_OPT,
  JT_PHASES,
  JT_RAM,
  JT_SPAWN_RECORD,
  JT_SPAWN_UID,
  JT_STATUS,
  JT_REFILL_MAX,
  JT_TUNING,
  JT_TWIN_HP_MAX,
  JULIUS,
  jtGrandCrossLine,
  jtShareHp,
  jtUnsafeMask,
  juliusTwinOptionBlock,
  juliusTwinOptions,
  juliusTwinSpoiler,
  readJulius,
} from '../src/engines/diamond/mods/juliusTwin';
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
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const jtOn = (params: Record<string, unknown> = {}, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = setDiamondModEnabled(base, 'juliusTwin', true);
  for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, 'juliusTwin', k, v as never);
  return d;
};
const sym = (label: string) => DS + parseInt(DS_TEMPLATES.juliusTwin!.symbols[label]!, 16);
const readOpts = (rom: Uint8Array) => rom.slice(sym('jt_opts') - GBA, sym('jt_opts') - GBA + JT_OPT.size);
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [...['header', 'credits', 'core', 'juliusTwin'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)), r2(DS_LAYOUT.sites.frameHook!), r2(DS_LAYOUT.sites.inputStamp!)];
const MARKERS = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}

/** A blank 8 MiB image with the core's EXPECT bytes and Julius's enemy entry and on-damaged literal. */
function synthetic(hp = 6000): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(DS_TEMPLATES.core!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const e = 0x080e9644 + JULIUS.id * 0x24;
  w32(e, JULIUS.create);
  w32(e + 4, JULIUS.update);
  rom.set([hp & 255, hp >>> 8], e + 0x0c - GBA);
  w32(JULIUS.onDamagedLiteral, JULIUS.onDamaged);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe('Second Julius: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/juliusTwin/julius_twin.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const t = DS_TEMPLATES.juliusTwin!;

  it('julius_twin.asm constants = JT_OPT / JT_FLAG / JT_RAM / phases / status codes; RAM inside layout.json', () => {
    const opt: Record<string, number> = {
      JTO_FLAGS: JT_OPT.flags, JTO_TRIES: JT_OPT.tries, JTO_THRESH: JT_OPT.threshold, JTO_AMOUNT: JT_OPT.amount, JTO_Y: JT_OPT.y,
      JTO_UPDATE: JT_OPT.update, JTO_VANILLA: JT_OPT.vanilla, JTO_SXLEFT: JT_OPT.screenXLeft, JTO_SXRIGHT: JT_OPT.screenXRight,
      JTO_DIEFRAMES: JT_OPT.dieFrames, JTO_RETRY: JT_OPT.retry, JTO_UNSAFE: JT_OPT.unsafe, JTO_DIESND: JT_OPT.dieSound,
      JTO_ARRSND: JT_OPT.arriveSound, JTO_GCLINE: JT_OPT.gcLine, JTO_SIZE: JT_OPT.size, JTF_ON: JT_FLAG.on, JTF_REFILL: JT_FLAG.refill,
      JTF_FLASH: JT_FLAG.flash, JTF_MUX: JT_FLAG.mux,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      JTR_PHASE: JT_RAM.phase, JTR_STATUS: JT_RAM.status, JTR_TRIES: JT_RAM.tries, JTR_DELAY: JT_RAM.delay, JTR_REAL: JT_RAM.real,
      JTR_TWIN: JT_RAM.twin, JTR_TWINHITS: JT_RAM.twinHits, JTR_HOLDS: JT_RAM.holds, JTR_FRAME: JT_RAM.frame, JTR_REALHP: JT_RAM.realHp,
      JTR_TWINHP: JT_RAM.twinHp, JTR_DYING: JT_RAM.dying, JTR_FIGHTS: JT_RAM.fights, JTR_KILLST: JT_RAM.killState,
      JTR_REALHITS: JT_RAM.realHits, JTR_WAITED: JT_RAM.waited, JTR_LAST: JT_RAM.lastDamage, JTR_SIZE: JT_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    const mux: Record<string, number> = {
      JTD_FRAME: JT_MUX_RAM.frame, JTD_PAGE: JT_MUX_RAM.page, JTD_VSLOT: JT_MUX_RAM.vslot, JTD_TURN: JT_MUX_RAM.turn, JTD_OFF: JT_MUX_RAM.off,
      JTD_CONFLICTS: JT_MUX_RAM.conflicts, JTD_HIDDEN: JT_MUX_RAM.hidden, JTD_LOADS: JT_MUX_RAM.loads, JTD_WRAPS: JT_MUX_RAM.wraps, JTD_SIZE: JT_MUX_RAM.size,
    };
    for (const [k, v] of Object.entries(mux)) expect(eq[k], k).toBe(v);
    JT_PHASES.forEach((p, i) => expect(eq[`JTP_${p.toUpperCase()}`], p).toBe(i));
    expect(JT_STATUS).toHaveLength(eq.JTS_REFILLED! + 1);
    const block = DS_LAYOUT.modules.juliusTwin!.ram[0]!;
    expect(block.start).toBe(JT_RAM.base);
    expect(block.endExclusive - block.start).toBe(JT_RAM.size);
    // the multiplexer's block (DS_RAM_JULIUSTWIN_1)
    expect(DS_LAYOUT.modules.juliusTwin!.ram).toHaveLength(2);
    const mb = DS_LAYOUT.modules.juliusTwin!.ram[1]!;
    expect(mb.start).toBe(JT_MUX_RAM.base);
    expect(mb.endExclusive - mb.start).toBe(JT_MUX_RAM.size);
    // the spawn record of uid 0x3D is the core's (DS_RAM_CORE_2 + 0x0C)
    expect(eq.JT_REC).toBe(0x0c);
    expect(JT_SPAWN_RECORD).toBe(DS_LAYOUT.modules.core!.ram.find((r) => r.what.startsWith('spawn records'))!.start + 0x0c);
    expect(JT_SPAWN_UID).toBe(0x3d);
    expect(eq.JT_JULIUS_ID).toBe(JULIUS.id);
  });

  it('the emulator script reads the same RAM and option block', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/juliusTwin-smoke.mjs')).href)) as Any;
    expect(smoke.JT.ram).toBe(JT_RAM.base);
    expect(smoke.JT.uid).toBe(JT_SPAWN_UID);
    expect(smoke.JT.update).toBe(JULIUS.update);
    expect(smoke.JT.phases).toEqual([...JT_PHASES]);
    expect(smoke.JT.status).toEqual([...JT_STATUS]);
    // the option block's size and Grand Cross line (2026-10-22), the cross entity the script looks for
    expect(smoke.JT.opts).toEqual({ size: JT_OPT.size, gcLine: JT_OPT.gcLine });
    expect(smoke.JT.cross).toBe(0x080d2369);
    expect(smoke.JT.gcDone).toBe(0x08);
    const gfx = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/juliusTwin-gfx.mjs')).href)) as Any;
    expect(gfx.JT_GFX.mux).toMatchObject({ base: JT_MUX_RAM.base, page: JT_MUX_RAM.page, vslot: JT_MUX_RAM.vslot, off: JT_MUX_RAM.off, conflicts: JT_MUX_RAM.conflicts, hidden: JT_MUX_RAM.hidden, loads: JT_MUX_RAM.loads, wraps: JT_MUX_RAM.wraps });
    // the vanilla routines the multiplexer calls, by address (julius_twin.asm .definelabel)
    const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/juliusTwin/julius_twin.asm'), 'utf8');
    const lab = (n: string) => Number(asm.match(new RegExp('^\\.definelabel ' + n + ',\\s+(0x[0-9A-Fa-f]+)', 'm'))?.[1]);
    expect(lab('JT_DrawSprite')).toBe(gfx.JT_GFX.drawSprite);
    expect(lab('JT_SlotPage')).toBe(0x0803b841);
    expect(lab('JT_QueuePage')).toBe(0x0803aa21);
    expect(lab('JT_AfterImage')).toBe(0x08045749);
    expect(lab('JT_RamBase')).toBe(0x084f0b14);
  });

  it('the template: frame hook 4, one slot output, no vanilla site; RAM holes only in its own block, the spawn record and the core state (hook mask)', () => {
    expect(t.frameHook).toEqual({ index: DS_LAYOUT.modules.juliusTwin!.hook, label: 'jt_frame' });
    expect(DS_LAYOUT.modules.juliusTwin!.hook).toBe(4);
    expect(Object.keys(t.templates)).toEqual(['juliustwin_code']);
    expect(t.expect).toEqual({});
    const slot = DS_LAYOUT.modules.juliusTwin!.rom[0]!;
    const code = t.templates.juliustwin_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.jt_opts_end!, 16) - parseInt(t.symbols.jt_opts!, 16)).toBe(JT_OPT.size);
    // every RAM hole '{u32(dsram+0x...)}' (before the 2026-10-19 verifier fix the regex lacked the 0x and matched none)
    const ramHoles = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)];
    expect(ramHoles.length).toBeGreaterThan(0);
    for (const m of ramHoles) {
      const a = 0x0203f000 + parseInt(m[1]!, 16);
      const own = (a >= JT_RAM.base && a < JT_RAM.base + JT_RAM.size) || (a >= JT_MUX_RAM.base && a < JT_MUX_RAM.base + JT_MUX_RAM.size);
      expect(own || a === JT_SPAWN_RECORD || a === DS_LAYOUT.modules.core!.ram[0]!.start, a.toString(16)).toBe(true);
    }
    expect(ramHoles.some((m) => 0x0203f000 + parseInt(m[1]!, 16) === JT_MUX_RAM.base)).toBe(true);
    // the hold reads the core's CORE_HOOKMASK (u16 at core state + 0x0A) and its own hook bit
    expect(fs.readFileSync(path.join(ROOT, 'src-asm/diamond/juliusTwin/julius_twin.asm'), 'utf8')).toMatch(/ldrh\s+r0, \[r0, CORE_HOOKMASK\]\s*;[^\n]*\n\s*lsr\s+r0, r0, DS_HOOK_JULIUSTWIN \+ 1/);
    // calls into the core: ds_spawn and the veneers only
    for (const m of code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)) expect(['ds_spawn', 'ds_call_r1', 'ds_call_r3']).toContain(m[1]);
    // the wrapper and the dying update are Thumb pointers into the slot (their addresses go into entity fields)
    const resolve = makeResolver({ core: DS_TEMPLATES.core!.symbols, juliusTwin: t.symbols }, { rom: DS, ram: 0x0203f000 });
    const bytes = instantiateTemplate(code.hex, DS + parseInt(code.site.slice(3), 16), resolve);
    const words = new Set<number>();
    for (let o = 0; o + 3 < bytes.length; o += 4) words.add(u32(bytes, o));
    expect(words.has(sym('jt_on_damaged') | 1)).toBe(true);
    expect(words.has(sym('jt_twin_dying') | 1)).toBe(true);
    expect(words.has(sym('jt_draw') | 1)).toBe(true); // the multiplexer's draw callback goes into entity +0x04
  });

  it("Grand Cross (2026-10-22): the spawn sets the twin's +0x14 bit 3; no spawn while Julius's own cast runs (state 8) or is due", () => {
    // Julius's vanilla trigger (docs/re/diamond/bosses.md 8): +0x14 bit 3 = cast (one shot per entity), state 8 = the cross
    expect(eq.JT_ENT_JFLAGS).toBe(0x14);
    expect(eq.JT_GC_DONE).toBe(0x08);
    expect(eq.JT_STATE_CROSS).toBe(8);
    const code = t.templates.juliustwin_code!;
    const resolve = makeResolver({ core: DS_TEMPLATES.core!.symbols, juliusTwin: t.symbols }, { rom: DS, ram: 0x0203f000 });
    const bytes = instantiateTemplate(code.hex, DS + parseInt(code.site.slice(3), 16), resolve);
    const base = DS + parseInt(code.site.slice(3), 16);
    const find = (seq: number[], from: string, to: string) => {
      const out: number[] = [];
      for (let a = sym(from); a + seq.length <= sym(to); a++) if (seq.every((b, k) => bytes[a - base + k] === b)) out.push(a);
      return out;
    };
    // jt_spawn_twin, r5 = the twin, before its first update: ldrb r1, [r5, #0x14]; movs r2, #8; orrs r1, r2; strb r1, [r5, #0x14]
    expect(find([0x29, 0x7d, 0x08, 0x22, 0x11, 0x43, 0x29, 0x75], 'jt_spawn_twin', 'jt_twin_gone')).toHaveLength(1);
    expect(find([0x29, 0x7d, 0x08, 0x22, 0x11, 0x43, 0x29, 0x75], 'jt_opts', 'jt_end')).toHaveLength(1);
    // jt_frame (WAIT): ldrb r0, [r4, #0x0A]; cmp r0, #8 | ldrb r0, [r4, #0x14]; movs r1, #8; tst r0, r1 | ldrh r1, [r7, #0x1C]
    for (const seq of [[0xa0, 0x7a, 0x08, 0x28], [0x20, 0x7d, 0x08, 0x21, 0x08, 0x42], [0xb9, 0x8b]]) expect(find(seq, 'jt_frame', 'jt_find'), seq.join()).toHaveLength(1);
    // in the source: after the HP and the wrapper; the guard after the refill branch, before the retry delay (refill
    // mode, the tries, the delay and the status codes are untouched); the line 0 = unknown
    expect(asm).toMatch(/ldr\s+r1, =jt_on_damaged \| 1\s*\n\s*str\s+r1, \[r5, r2\]\s*\n\s*ldrb r1, \[r5, JT_ENT_JFLAGS\][^\n]*\n\s*mov\s+r2, JT_GC_DONE[^\n]*\n\s*orr\s+r1, r2\s*\n\s*strb r1, \[r5, JT_ENT_JFLAGS\]/);
    expect(asm).toMatch(/bl\s+jt_refill\s*\n\s*b\s+@@out\s*\n@@spawn:\s*\n\s*ldrb r0, \[r4, ENT_STATE\][^\n]*\n\s*cmp\s+r0, JT_STATE_CROSS[^\n]*\n\s*beq\s+@@out/);
    expect(asm).toMatch(/ldrh r1, \[r7, JTO_GCLINE\]\s*\n\s*cmp\s+r1, 0[^\n]*\n\s*beq\s+@@due[\s\S]{0,120}blt\s+@@out\s*\n@@due:\s*\n\s*ldrb r0, \[r6, JTR_DELAY\]/);
    // the removal guard stays as it was: state 8 is in JTO_UNSAFE although the twin can no longer reach it
    expect(JT_TUNING.unsafeStates).toContain(8);
  });
});

// ------------------------------------------------------------------------------------------------ registry, links
describe('Second Julius: registry entry and links', () => {
  it('the twin defaults to a fixed 500 HP (mode twin, 2026-10-20); the share and the refill stay; params appended', () => {
    const def = dsMod('juliusTwin')!;
    expect(def.params.map((p) => p.id)).toEqual(['mode', 'threshold', 'twinHp', 'twinHpPercent']);
    const mode = def.params[0]!;
    expect(mode.kind === 'choice' && mode.choices.map((c) => c.value)).toEqual(['twin', 'refill', 'twinShare']);
    expect(mode.default).toBe('twin');
    expect(def.params[1]).toMatchObject({ kind: 'int', default: 500, min: 100, max: 3000, step: 50, unit: 'HP' });
    expect(def.params[2]).toMatchObject({ kind: 'int', default: 500, min: 100, max: 3000, step: 50, unit: 'HP' });
    expect(def.params[3]).toMatchObject({ kind: 'int', default: 100, min: 10, max: 100, step: 5, unit: '%' });
    expect(normalizeDiamondSettings({ enabled: true }).mods.juliusTwin.params).toEqual({ mode: 'twin', threshold: 500, twinHp: 500, twinHpPercent: 100 });
  });

  it('a link from before the share (mode twin, threshold, twinHp; no twinHpPercent) keeps its fixed twin HP', () => {
    // [layout 1, flags 0][code 13, length 6][on][mode index 0 = twin][threshold 500][twinHp 500] (zigzag varints)
    const old = encodeQolBytes([1, 0, 13, 6, 1, 0, 0xe8, 0x07, 0xe8, 0x07]);
    const d = decodeDiamondLink({ ds: '1', dso: old, dsdbg: null });
    expect(d.warnings).toEqual([]);
    const p = normalizeDiamondSettings(d.settings).mods.juliusTwin;
    expect(p).toEqual({ enabled: true, params: { mode: 'twin', threshold: 500, twinHp: 500, twinHpPercent: 100 } });
    expect(juliusTwinOptions(p.params, { hp: 6000, update: JULIUS.update, onDamaged: JULIUS.onDamaged })).toMatchObject({ mode: 'twin', amount: 500, sharePercent: null });
    // a new link carries the mode (and the share) explicitly, and round-trips
    const now = diamondLinkBytes(jtOn({ mode: 'twinShare', twinHpPercent: 80 })).dso!;
    const back = decodeDiamondLink({ ds: '1', dso: encodeQolBytes(now), dsdbg: null });
    expect(normalizeDiamondSettings(back.settings).mods.juliusTwin.params).toEqual({ mode: 'twinShare', threshold: 500, twinHp: 500, twinHpPercent: 80 });
  });

  it('a link of the 2026-10-19 default (mode twinShare) keeps its full copy; a link of the new default has the fixed 500 HP', () => {
    // [layout 1, flags 0][code 13, length 8][on][mode index 2 = twinShare][threshold 500][twinHp 500][twinHpPercent 100]
    const shareRecord = [1, 0, 13, 8, 1, 2, 0xe8, 0x07, 0xe8, 0x07, 0xc8, 0x01];
    const p = normalizeDiamondSettings(decodeDiamondLink({ ds: '1', dso: encodeQolBytes(shareRecord), dsdbg: null }).settings).mods.juliusTwin;
    expect(p).toEqual({ enabled: true, params: { mode: 'twinShare', threshold: 500, twinHp: 500, twinHpPercent: 100 } });
    expect(juliusTwinOptions(p.params, { hp: 6000, update: JULIUS.update, onDamaged: JULIUS.onDamaged })).toMatchObject({ mode: 'twin', amount: 6000, sharePercent: 100 });
    // that record is what a build of 2026-10-19 wrote for the mod switched on with its defaults
    expect([...diamondLinkBytes(jtOn({ mode: 'twinShare' })).dso!]).toEqual(shareRecord);
    // the new default: mode index 0 (twin) in the record
    expect([...diamondLinkBytes(jtOn()).dso!]).toEqual([1, 0, 13, 8, 1, 0, 0xe8, 0x07, 0xe8, 0x07, 0xc8, 0x01]);
    expect(juliusTwinOptions(normalizeDiamondSettings(jtOn()).mods.juliusTwin.params, { hp: 6000, update: JULIUS.update, onDamaged: JULIUS.onDamaged })).toMatchObject({ mode: 'twin', amount: 500, sharePercent: null });
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe('Second Julius: option block and spoiler', () => {
  it("the twin HP: the fixed HP (default 500), or a share of Julius's HP in this ROM; the refill amount", () => {
    const j = (hp: number) => ({ hp, update: JULIUS.update, onDamaged: JULIUS.onDamaged });
    expect(juliusTwinOptions({}, j(6000))).toEqual({ mode: 'twin', threshold: 500, amount: 500, update: JULIUS.update, onDamaged: JULIUS.onDamaged, sharePercent: null, gcLine: 2000 });
    expect(juliusTwinOptions({ mode: 'twinShare' }, j(6000))).toEqual({ mode: 'twin', threshold: 500, amount: 6000, update: JULIUS.update, onDamaged: JULIUS.onDamaged, sharePercent: 100, gcLine: 2000 });
    expect(juliusTwinOptions({ mode: 'twinShare', twinHpPercent: 50, twinHp: 900 }, j(4321))).toMatchObject({ mode: 'twin', amount: 2160, sharePercent: 50 });
    expect(juliusTwinOptions({ mode: 'twin', twinHp: 900, twinHpPercent: 50 }, j(4321))).toMatchObject({ mode: 'twin', amount: 900, sharePercent: null });
    expect(juliusTwinOptions({ mode: 'refill', twinHp: 1200 }, j(4321))).toMatchObject({ mode: 'refill', amount: 1200, sharePercent: null });
    // Fuse may scale his HP up to x2: a full copy is not cut at the refill's 9999; only the module's shield bounds it
    expect(juliusTwinOptions({ mode: 'twinShare' }, j(12000)).amount).toBe(12000);
    expect(jtShareHp(40000, 100)).toBe(JT_TWIN_HP_MAX);
    expect(JT_TWIN_HP_MAX).toBeLessThan(0x7000);
    expect(jtShareHp(5, 10)).toBe(1);
    expect(u16(juliusTwinOptionBlock({ mode: 'twin', threshold: 500, amount: 12000, update: JULIUS.update, onDamaged: JULIUS.onDamaged }), JT_OPT.amount)).toBe(12000);
    expect(u16(juliusTwinOptionBlock({ mode: 'refill', threshold: 500, amount: 12000, update: JULIUS.update, onDamaged: JULIUS.onDamaged }), JT_OPT.amount)).toBe(JT_REFILL_MAX);
  });

  it('twin and refill modes, the absolute threshold, the fixed tuning (with the page multiplexer)', () => {
    const b = juliusTwinOptionBlock({ mode: 'twin', threshold: 500, amount: 500, update: JULIUS.update, onDamaged: JULIUS.onDamaged });
    expect(JT_TUNING.multiplex).toBe(true);
    expect(b[JT_OPT.flags]).toBe(JT_FLAG.on | JT_FLAG.flash | JT_FLAG.mux);
    const noMux = { ...JT_TUNING, multiplex: false } as unknown as typeof JT_TUNING;
    expect(juliusTwinOptionBlock({ mode: 'twin', threshold: 500, amount: 500, update: JULIUS.update, onDamaged: JULIUS.onDamaged }, noMux)[JT_OPT.flags]).toBe(JT_FLAG.on | JT_FLAG.flash);
    expect(b[JT_OPT.tries]).toBe(JT_TUNING.tries);
    expect(u16(b, JT_OPT.threshold)).toBe(500);
    expect(u16(b, JT_OPT.amount)).toBe(500);
    expect(u16(b, JT_OPT.y)).toBe(175);
    expect(u32(b, JT_OPT.update)).toBe(0x080cfed1);
    expect(u32(b, JT_OPT.vanilla)).toBe(0x080d1a45);
    expect(u16(b, JT_OPT.screenXLeft)).toBe(200);
    expect(u16(b, JT_OPT.screenXRight)).toBe(40);
    expect(b[JT_OPT.dieFrames]).toBe(0x40);
    expect(b[JT_OPT.retry]).toBe(30);
    // never removed in its intro (1), Grand Cross (8: unreachable for the twin since 2026-10-22, kept), 9, 12, 13;
    // states >= 16 (0xF0) never either
    expect(u16(b, JT_OPT.unsafe)).toBe((1 << 1) | (1 << 8) | (1 << 9) | (1 << 12) | (1 << 13));
    expect(jtUnsafeMask([1, 8, 0xf0])).toBe((1 << 1) | (1 << 8));
    expect(u16(b, JT_OPT.dieSound)).toBe(0x1e1);
    expect(u16(b, JT_OPT.arriveSound)).toBe(0);
    const r = juliusTwinOptionBlock({ mode: 'refill', threshold: 3000, amount: 100, update: JULIUS.update, onDamaged: JULIUS.onDamaged });
    expect(r[JT_OPT.flags]).toBe(JT_FLAG.on | JT_FLAG.refill | JT_FLAG.flash | JT_FLAG.mux);
    expect(u16(r, JT_OPT.threshold)).toBe(3000);
    expect(u16(r, JT_OPT.amount)).toBe(100);
  });

  it('the spoiler line: mode, threshold, Julius\'s HP in this ROM, the twin HP or the refill; nothing rolled', () => {
    expect(juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 500 }, 6000)).toBe(
      'Second Julius: at 500 HP or less (absolute; Julius has 6000 HP in this ROM) a second Julius with 500 HP joins on the far side of the screen, straight into the fight (no intro); ' +
        "it never casts Grand Cross and does not join while Julius's own Grand Cross (once, below 2000 HP) runs or is still due; " +
        'Julius cannot fall below 1 HP while the second one is to come or stands, so the defeat scene plays once, after both; nothing is rolled',
    );
    expect(juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 6000, sharePercent: 100 }, 6000)).toBe(
      "Second Julius: at 500 HP or less (absolute; Julius has 6000 HP in this ROM) a second Julius with 100% of Julius's HP (6000 of 6000) joins on the far side of the screen, straight into the fight (no intro); " +
        "it never casts Grand Cross and does not join while Julius's own Grand Cross (once, below 2000 HP) runs or is still due; " +
        'Julius cannot fall below 1 HP while the second one is to come or stands, so the defeat scene plays once, after both; nothing is rolled',
    );
    expect(juliusTwinSpoiler({ mode: 'refill', threshold: 800, amount: 1200 }, 9000)).toBe(
      'Second Julius (fallback mode): at 800 HP or less (absolute; Julius has 9000 HP in this ROM) Julius regains 1200 HP, once; nothing is rolled',
    );
  });

  it("the Grand Cross line (2026-10-22): a third of Julius's HP in this ROM (2000 for the game's 6000) in every mode; 0 when unknown", () => {
    const j = (hp: number) => ({ hp, update: JULIUS.update, onDamaged: JULIUS.onDamaged });
    // his trigger: HP < Divide2(table HP, 3)
    expect(jtGrandCrossLine(6000)).toBe(2000);
    expect(jtGrandCrossLine(9999)).toBe(3333);
    expect(jtGrandCrossLine(3000)).toBe(1000);
    expect(jtGrandCrossLine(11340)).toBe(3780);
    expect(jtGrandCrossLine(4321)).toBe(1440);
    for (const mode of ['twin', 'twinShare', 'refill']) {
      expect(juliusTwinOptions({ mode }, j(6000)).gcLine, mode).toBe(2000);
      expect(juliusTwinOptions({ mode }, j(4321)).gcLine, mode).toBe(1440);
    }
    const b = juliusTwinOptionBlock(juliusTwinOptions({}, j(6000)));
    expect(b).toHaveLength(0x20);
    expect(u16(b, JT_OPT.gcLine)).toBe(2000);
    expect(u16(b, 0x1e)).toBe(0); // padding
    expect(u16(juliusTwinOptionBlock(juliusTwinOptions({ mode: 'twinShare', twinHpPercent: 50 }, j(4321))), JT_OPT.gcLine)).toBe(1440);
    // without a line (a hand-made option set): 0 = unknown, the twin then waits only while his cross runs
    expect(u16(juliusTwinOptionBlock({ mode: 'twin', threshold: 500, amount: 500, update: JULIUS.update, onDamaged: JULIUS.onDamaged }), JT_OPT.gcLine)).toBe(0);
    // the engine on a synthetic ROM: the line of the HP in the final ROM
    expect(u16(readOpts(diamondLayer.apply(synthetic(), jtOn(), { seed: 7 }).rom), JT_OPT.gcLine)).toBe(2000);
    expect(u16(readOpts(diamondLayer.apply(synthetic(11340), jtOn({ mode: 'twinShare' }), { seed: 7 }).rom), JT_OPT.gcLine)).toBe(3780);
    expect(u16(readOpts(diamondLayer.apply(synthetic(3000), jtOn({ mode: 'twin', twinHp: 650 }), { seed: 7 }).rom), JT_OPT.gcLine)).toBe(1000);
  });

  it('the spoiler line says the second Julius never casts Grand Cross and waits while Julius\'s own one runs or is due (2026-10-22)', () => {
    for (const o of [{ mode: 'twin', threshold: 500, amount: 500 }, { mode: 'twin', threshold: 900, amount: 4999, sharePercent: 50 }] as const) {
      const s = juliusTwinSpoiler(o, 9999);
      expect(s).toContain('it never casts Grand Cross');
      expect(s).toContain("does not join while Julius's own Grand Cross (once, below 3333 HP) runs or is still due");
    }
    expect(juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 500 }, 3000)).toContain('(once, below 1000 HP)');
    // the refill mode has no second Julius: no Grand Cross clause
    expect(juliusTwinSpoiler({ mode: 'refill', threshold: 500, amount: 500 }, 6000)).not.toContain('Grand Cross');
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('Second Julius: the engine on a synthetic ROM', () => {
  it('writes the core, hook 4, its slot, the header and the credits; no vanilla byte of Julius', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, jtOn(), { seed: 7 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'juliusTwin']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4 * 4)).toBe(sym('jt_frame') | 1);
    // the default: the twin with a fixed 500 HP
    expect([...readOpts(r.rom)]).toEqual([...juliusTwinOptionBlock({ mode: 'twin', threshold: 500, amount: 500, update: JULIUS.update, onDamaged: JULIUS.onDamaged, gcLine: 2000 })]);
    expect(r.spoiler).toContain(`  ${juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 500 }, 6000)}`);
    // a scaled Julius: the share follows his HP; the fixed HP stays fixed
    expect(u16(readOpts(diamondLayer.apply(synthetic(11340), jtOn(), { seed: 7 }).rom), JT_OPT.amount)).toBe(500);
    expect(u16(readOpts(diamondLayer.apply(synthetic(11340), jtOn({ mode: 'twinShare' }), { seed: 7 }).rom), JT_OPT.amount)).toBe(11340);
    expect(u16(readOpts(diamondLayer.apply(synthetic(11340), jtOn({ mode: 'twinShare', twinHpPercent: 25 }), { seed: 7 }).rom), JT_OPT.amount)).toBe(2835);
    const fixed = diamondLayer.apply(synthetic(11340), jtOn({ mode: 'twin', twinHp: 650 }), { seed: 7 });
    expect(u16(readOpts(fixed.rom), JT_OPT.amount)).toBe(650);
    expect(fixed.spoiler).toContain(`  ${juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 650 }, 11340)}`);
    expect(r.warnings).toEqual([]);
    expect(r.credits).toEqual([]);
  });

  it('refill mode and other numbers go into the option block; a threshold at or above his HP warns', () => {
    const rom = synthetic(400);
    const r = diamondLayer.apply(rom, jtOn({ mode: 'refill', threshold: 700, twinHp: 1500 }), { seed: 7 });
    const o = readOpts(r.rom);
    expect(o[JT_OPT.flags]! & JT_FLAG.refill).toBe(JT_FLAG.refill);
    expect(u16(o, JT_OPT.threshold)).toBe(700);
    expect(u16(o, JT_OPT.amount)).toBe(1500);
    expect(r.spoiler.some((l) => l.includes('Second Julius (fallback mode): at 700 HP or less (absolute; Julius has 400 HP in this ROM) Julius regains 1500 HP, once'))).toBe(true);
    expect(r.warnings.some((w) => w.includes('the threshold (700 HP) is at or above Julius\'s HP in this ROM (400)'))).toBe(true);
  });

  it('is deterministic and independent of the seed (nothing rolled); with the mod off nothing is written', () => {
    const rom = synthetic();
    const a = diamondLayer.apply(rom, jtOn(), { seed: 1 });
    const b = diamondLayer.apply(rom, jtOn(), { seed: 99 });
    expect(Buffer.from(a.rom).equals(Buffer.from(b.rom))).toBe(true);
    const off: DiamondSettings = { enabled: true, mods: { juliusTwin: { enabled: false, params: { threshold: 900, mode: 'refill' } } } };
    const n = diamondLayer.apply(rom, off, { seed: 1 });
    expect(n.writes).toEqual([]);
    expect(n.rom).toBe(rom);
  });

  it('refuses a ROM whose Julius (enemy entry or on-damaged callback) was changed: MOD_PRECHECK, nothing returned', () => {
    const a = synthetic();
    a[0x080e9644 + JULIUS.id * 0x24 + 4 - GBA] ^= 0x10;
    expect(() => diamondLayer.apply(a, jtOn(), { seed: 1 })).toThrow(DiamondError);
    try {
      diamondLayer.apply(a, jtOn(), { seed: 1 });
    } catch (e) {
      expect((e as DiamondError).code).toBe('MOD_PRECHECK');
      expect((e as DiamondError).mod).toBe('juliusTwin');
    }
    const b = synthetic();
    b[JULIUS.onDamagedLiteral - GBA] = 0x41;
    expect(() => diamondLayer.apply(b, jtOn(), { seed: 1 })).toThrow(/on-damaged callback/);
    expect(() => readJulius(synthetic())).not.toThrow();
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('Second Julius on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  const qol = createQolEngine();
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string }[] = [];

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const variants: [string, string, number, Partial<CombinedSettings>][] = [
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242 (area randomizer, dead-end boss shuffle)', 'CopperSoul2026', 424242, { order: 'fuse-then-qol' }],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', 'CopperSoul2026', 777, { order: 'qol-then-fuse' }],
      ['CopperSoul2026 without QoL, seed 5', 'CopperSoul2026', 5, { qol: null }],
      ['Fuse DoorAllBosses (door randomizer), seed 9999', 'fuse:DoorAllBosses', 9999, {}],
    ];
    for (const [name, preset, seed, extra] of variants) {
      const s = { ...plainPreset(preset), ...extra } as CombinedSettings;
      s.fuse.seed = seed;
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('Julius in the clean ROM and in every output: his functions and callback as the module expects', () => {
    expect(readJulius(clean)).toEqual({ hp: 6000, update: JULIUS.update, onDamaged: JULIUS.onDamaged });
    for (const b of bases) expect(readJulius(b.rom).update, b.name).toBe(JULIUS.update);
  });

  it('clean ROM, every mode (share, fixed, refill): only the allocated ranges change; the option block and the twin HP', () => {
    for (const mode of ['twinShare', 'twin', 'refill']) {
      const r = diamondLayer.apply(clean, jtOn({ mode }), { seed: 3, cleanRom: clean });
      for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), `${mode} ${a.toString(16)}`).toBe(true);
      expect(readOpts(r.rom)[JT_OPT.flags]).toBe(JT_FLAG.on | JT_FLAG.flash | JT_FLAG.mux | (mode === 'refill' ? JT_FLAG.refill : 0));
      expect(u16(readOpts(r.rom), JT_OPT.amount), mode).toBe(mode === 'twinShare' ? 6000 : 500);
      expect(u32(r.rom, 0x08043104 - GBA)).toBe((DS + parseInt(DS_TEMPLATES.core!.symbols.ds_dispatch!, 16)) | 1);
    }
  });

  it('pipeline outputs: only the allocated ranges change and never a byte Fuse or the QoL changed; deterministic', () => {
    for (const b of bases) {
      const d = jtOn({ mode: 'twin', threshold: 650, twinHp: 800 });
      const r = diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean });
      for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${a.toString(16)}`).toBe(true);
      for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(b.rom[a - GBA], `${b.name} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
      const o = readOpts(r.rom);
      expect(u16(o, JT_OPT.threshold)).toBe(650);
      expect(u16(o, JT_OPT.amount)).toBe(800);
      expect(r.spoiler).toContain(`  ${juliusTwinSpoiler({ mode: 'twin', threshold: 650, amount: 800 }, readJulius(b.rom).hp)}`);
      expect(Buffer.from(diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
      // the share: of Julius's HP as Fuse left it in this output
      const hp = readJulius(b.rom).hp;
      const s = diamondLayer.apply(b.rom, jtOn({ mode: 'twinShare', twinHpPercent: 75 }), { seed: b.settings.fuse.seed, cleanRom: clean });
      expect(u16(readOpts(s.rom), JT_OPT.amount), b.name).toBe(jtShareHp(hp, 75));
    }
  });

  it('DiamondSoul on with this mod off (parameters changed) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = { enabled: true, mods: { juliusTwin: { enabled: false, params: { mode: 'refill', threshold: 1000 } } } };
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 900_000);

  it('through generateCombined: _(ds), the spoiler line; only the allocation and the marker table change', async () => {
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: jtOn() }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const hp = readJulius(b.rom).hp;
      expect(r.spoiler.split('\n')).toContain(`  ${juliusTwinSpoiler({ mode: 'twin', threshold: 500, amount: 500 }, hp)}`);
      expect(u16(readOpts(r.rom), JT_OPT.amount), b.name).toBe(500); // the default: a fixed 500 HP
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, MARKERS]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
  }, 900_000);
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('Second Julius in the headless emulator (tools/emu)', () => {
  it('the twin appears once at the threshold, Julius is held at 1 HP, the twin falls cleanly, then the vanilla defeat (both kill orders)', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-jt-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, setDiamondModEnabled(jtOn(), 'gym', true), { seed: 424242, cleanRom: clean, test: true });
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'jt-test.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'jt-test.json'), JSON.stringify({ name: 'jt-test', targets: findGymTargets(r.rom), mods: { juliusTwin: {} } }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/juliusTwin-smoke.mjs')).href)) as Any;
      const rep = await smoke.runJuliusSmoke({ rom: romFile, out: path.join(dir, 'shots'), long: 1200 });
      expect(rep.error).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(Object.keys(rep.checks).length).toBeGreaterThanOrEqual(30);
      expect(rep['main.spawn'].twin).toMatchObject({ hp: 500, varA: 0 }); // the default: a fixed 500 HP
      // Grand Cross (2026-10-22): the twin carries the cast bit from its first sample and never casts; it comes only
      // after Julius's own cross (running at the fight savestate: the gym's test HP is below his line)
      for (const k of ['twinGcBitAtSpawn', 'twinNotDuringRealCross', 'spawnAfterRealCross', 'twinNeverState8', 'noCrossWhileTwin', 'twinNoStagger', 'realCastsAtMostOnce', 'killStateNot8', 'removalWaitShort']) {
        expect(rep.checks[`main.${k}`], k).toBe(true);
      }
      expect(rep.checks['toggle.twinNeverCasts']).toBe(true);
      expect(rep.checks['main.drawWrapped']).toBe(true);
      expect(rep.checks['main.drawUnwrapped']).toBe(true);
      expect(rep.checks.twinHpAsBuilt).toBe(true);
      expect(rep['main.hold'].holds).toBeGreaterThan(0);
      expect(rep.emulator.result).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);

  it('graphics: with the page multiplexer both Juliuses are drawn from the right tiles; without it they are not; same gameplay', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-jtg-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const r = diamondLayer.apply(clean, setDiamondModEnabled(jtOn(), 'gym', true), { seed: 424242, cleanRom: clean, test: true });
      const { findGymTargets } = await import('../src/engines/diamond/mods/gym');
      const romFile = path.join(dir, 'jt-gfx.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'jt-gfx.json'), JSON.stringify({ name: 'jt-gfx', targets: findGymTargets(r.rom), mods: { juliusTwin: {} } }));
      const gfx = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/juliusTwin-gfx.mjs')).href)) as Any;
      const rep = await gfx.runJuliusGfx({ rom: romFile, out: path.join(dir, 'gfx'), frames: 900, noShots: true });
      expect(rep.error).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(rep.mux).toBe(true);
      // the game's own behaviour (the shared slot): garbled frames; the multiplexer: none, and both Juliuses were drawn
      expect(rep.scenarios.fight.off.garbledFrames).toBeGreaterThan(0);
      expect(rep.scenarios.fight.on.garbledFrames).toBe(0);
      expect(rep.scenarios.fight.on.mux.conflicts).toBeGreaterThan(0);
      expect(rep.scenarios.fight.sameGameplay).toBe(true);
      expect(rep.scenarios.falls.garbledFrames).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
