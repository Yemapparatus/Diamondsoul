// The arena effects' text label (the user's request after the play-test of 2026-10-20: "Add text label for
// windy/bouncy"): module roomEffectsLabel (src-asm/diamond/roomEffectsLabel, src/engines/diamond/mods/roomEffectsLabel.ts),
// our own code beside the vendor-gated room-effect module.
//   * one layout for the asm, the engine, the emulator script and layout.json (RAM, hook 14, slot, the string-table site);
//   * the registry: Windy / bouncy arenas' appended shared parameter `label` (on by default) and the companion module;
//     since 2026-10-22 its owner is retired, so the label is always on (an old link that switched it off is told so);
//   * the engine: the label is written exactly when the room-effect module is (for any challenge with an arena
//     effect), never in a build without the room-effect module, and only where layout.json allows;
//   * with AOS_ROM: the three French string-table entries hold the vanilla words in the clean ROM and in pipeline
//     outputs (both patch orders), and the label strings decode through GetStringByIndex's table.
// The emulator test (the popup on Great Armor / Big Golem, never in a cutscene, once per entry) is
// tools/emu/scripts/roomEffectsLabel-smoke.mjs.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, DsBoss } from '../src/engines/types';
import {
  decodeDiamondLink,
  dsMod,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
  withCompanionModules,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, createDiamondLayer, diamondLayer, hexBytes, type DsModuleTemplates } from '../src/engines/diamond/index';
import { RM_RAM } from '../src/engines/diamond/mods/roomEffects';
import { LBL_FLAG, LBL_OPT, LBL_RAM, LBL_READS_RM, LBL_STRING_IDS, LBL_STRING_TABLE, LBL_TEXT, labelStringId } from '../src/engines/diamond/mods/roomEffectsLabel';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { oldDso, oldRecord } from './helpers/ds-old-link';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const T = () => DS_TEMPLATES.roomEffectsLabel!;
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const SITE = DS_LAYOUT.sites.rmLabelStrs!;
const VANILLA_WORDS = [0x08107578, 0x0810758c, 0x081075a4];
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const m of ['core', 'roomEffectsLabel']) for (const e of Object.values(DS_TEMPLATES[m]!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  return rom;
}
/** The boss challenges with these arena effects (their swarms off). */
function arenas(effects: Partial<Record<DsBoss, string>>): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const [b, e] of Object.entries(effects)) d = setDiamondParam(setDiamondParam(setDiamondModEnabled(d, b as never, true), b as never, 'swarm', 'off'), b as never, 'roomEffect', e!);
  return d;
}
const labelWritten = (r: { writes: { owner: string }[] }) => r.writes.some((w) => w.owner === 'roomEffectsLabel');
const hookEntry = (rom: Uint8Array, i: number) => u32(rom, DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) + 4 * i - GBA);
/** The game string at `addr` (01 00 <text> 06 0A) as text, or null. */
function gameString(rom: Uint8Array, addr: number): string | null {
  const o = addr - GBA;
  if (rom[o] !== 1 || rom[o + 1] !== 0) return null;
  let s = '';
  for (let i = o + 2; i < o + 64; i++) {
    if (rom[i] === 6 && rom[i + 1] === 10) return s;
    s += String.fromCharCode(rom[i]!);
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ layout
describe('room-effect label: one layout for the asm, the engine, the emulator script and layout.json', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/roomEffectsLabel/label.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('label.asm reads the room-effect RAM at the offsets roomEffects.ts (and room_effects.asm) define', () => {
    expect({ mode: eq.LBL_RM_MODE, active: eq.LBL_RM_ACTIVE, list: eq.LBL_RM_LIST, lastFrame: eq.LBL_RM_LASTFRAME, magic: eq.LBL_RM_MAGIC }).toEqual(LBL_READS_RM);
    for (const [k, v] of Object.entries(LBL_READS_RM)) expect(v, k).toBe((RM_RAM as Record<string, number>)[k]);
    expect(eq.LBL_RM_MAGIC_VALUE).toBe(0x444f4d52);
  });

  it('its own RAM block, option block and hook: label.asm = roomEffectsLabel.ts = layout.json', () => {
    expect({ list: eq.LBR_LIST, shown: eq.LBR_SHOWN, mode: eq.LBR_MODE, count: eq.LBR_COUNT, id: eq.LBR_ID, defer: eq.LBR_DEFER, frame: eq.LBR_FRAME, size: eq.LBR_SIZE }).toEqual({
      list: LBL_RAM.list, shown: LBL_RAM.shown, mode: LBL_RAM.mode, count: LBL_RAM.count, id: LBL_RAM.id, defer: LBL_RAM.defer, frame: LBL_RAM.frame, size: LBL_RAM.size,
    });
    expect([eq.LBO_FLAGS, eq.LBO_SIZE, eq.LBF_ON]).toEqual([LBL_OPT.flags, LBL_OPT.size, LBL_FLAG.on]);
    const m = DS_LAYOUT.modules.roomEffectsLabel!;
    expect(m.ram).toEqual([{ start: LBL_RAM.base, endExclusive: LBL_RAM.base + LBL_RAM.size, what: 'room-effect label' }]);
    expect(m.hook).toBe(14);
    expect(m.hook).toBeGreaterThan(DS_LAYOUT.modules.roomEffects!.hook!); // the dispatcher runs the room effect first
    expect(m.vendor).toBeNull(); // our own code, not gated like the room-effect module
    expect(m.sites).toEqual(['rmLabelStrs']);
    expect([SITE.start, SITE.endExclusive]).toEqual([LBL_STRING_TABLE + 4 * LBL_STRING_IDS.windy, LBL_STRING_TABLE + 4 * (LBL_STRING_IDS.both + 1)]);
    // the ids are the last three of the French section (0x3C4..0x787 of GetStringByIndex's table)
    expect([LBL_STRING_IDS.windy, LBL_STRING_IDS.bouncy, LBL_STRING_IDS.both]).toEqual([0x785, 0x786, 0x787]);
    expect(LBL_STRING_IDS.both).toBe(0x3c4 * 2 - 1);
    expect([labelStringId(0), labelStringId(1), labelStringId(2), labelStringId(3), labelStringId(0x81)]).toEqual([null, 0x785, 0x786, 0x787, 0x785]);
  });

  it('the emulator script reads the same RAM', async () => {
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/roomEffectsLabel-smoke.mjs')).href)) as Record<string, unknown>;
    expect(lib.LBL).toEqual({ ...LBL_RAM });
    expect(lib.LBL_IDS).toEqual({ ...LBL_STRING_IDS });
  });

  it('the template: our own module (not in vendor/), hook 14, three strings, the string-table site with its EXPECT', () => {
    const t = T();
    expect(t.placeholder).toBeFalsy();
    expect(t.stub).toBeFalsy();
    expect(fs.existsSync(path.join(ROOT, 'src/engines/diamond/templates/roomEffectsLabel.json'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'vendor/diamond/roomEffectsLabel.json'))).toBe(false);
    expect(asm).toMatch(/Our own work/);
    expect(t.frameHook).toEqual({ index: 14, label: 'lbl_frame' });
    const code = t.templates.lbl_code!;
    expect(code.site).toBe('DS+0x1F000');
    expect(code.len).toBeLessThanOrEqual(0x200);
    // holes: its RAM, the room-effect RAM it reads, its option block, the core's call veneer; nothing else moves
    expect([...code.hex.matchAll(/\{[^}]+\}/g)].map((m) => m[0]).sort()).toEqual(['{bl(ds:core.ds_call_r1)}', '{u32(dsram+0x100)}', '{u32(dsram+0x7E0)}', '{u32(ds:roomEffectsLabel.lbl_opts)}'].sort());
    expect(t.templates.lbl_strptrs).toMatchObject({ site: '0x0850894C', len: 12, holes: 3 });
    expect(t.templates.lbl_strptrs!.hex).toBe('{u32(ds:roomEffectsLabel.lbl_str_windy)}{u32(ds:roomEffectsLabel.lbl_str_bouncy)}{u32(ds:roomEffectsLabel.lbl_str_both)}');
    const want = VANILLA_WORDS.flatMap((w) => [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, w >>> 24]);
    expect(t.expect).toEqual({ rmlabelstrs: { site: '0x0850894C', len: 12, hex: Buffer.from(want).toString('hex') } });
  });
});

// ------------------------------------------------------------------------------------------------ registry
describe('room-effect label: the setting', () => {
  it("is Windy / bouncy arenas' last parameter (appended), shared, on by default, and switches the companion module", () => {
    const def = dsMod('roomEffects')!;
    const p = def.params[def.params.length - 1]!;
    expect(p).toMatchObject({ kind: 'bool', id: 'label', default: true, moduleWide: true });
    expect(p.testOnly).toBeFalsy();
    expect(p.label).toBe('Shared: show "Windy" / "Bouncy" when the effect starts');
    expect(def.companionModules).toEqual({ roomEffectsLabel: 'label' });
    const on = normalizeDiamondSettings({ enabled: true });
    expect(withCompanionModules(['core', 'swarms', 'roomEffects'], (id) => on.mods[id].params)).toEqual(['core', 'swarms', 'roomEffects', 'roomEffectsLabel']);
    expect(withCompanionModules(['core', 'swarms'], (id) => on.mods[id].params)).toEqual(['core', 'swarms']);
    expect(withCompanionModules(['roomEffects'], () => ({ label: false }))).toEqual(['roomEffects']);
    // its owner is retired (2026-10-22): the setting always keeps its default, so the label is always on
    expect(def.retired).toMatch(/retired on 2026-10-22/);
    const off = normalizeDiamondSettings(setDiamondParam(setDiamondModEnabled({ enabled: true }, 'roomEffects', true), 'roomEffects', 'label', false));
    expect(off.mods.roomEffects).toMatchObject({ enabled: false, params: { label: true } });
  });

  it('an old link that switched the label off (or set another shared setting) decodes with the retirement warning; the label stays on', () => {
    const why = `This link was made before a DiamondSoul change: ${dsMod('roomEffects')!.retired}`;
    const ga = oldRecord('greatArmor', true, { swarm: 'off', roomEffect: 'windy' });
    for (const [label, rec] of [
      ['label off, the switch itself off', oldRecord('roomEffects', false, { label: false })],
      ['warm-up changed, the switch itself off', oldRecord('roomEffects', false, { warmupFrames: 120 })],
      ['the switch on with a grid', oldRecord('roomEffects', true, { bosses: { death: 'windy' } })],
    ] as const) {
      const old = decodeDiamondLink({ ds: '1', dso: oldDso(rec, ga), dsdbg: null });
      expect(old.warnings, label).toEqual([why]);
      const n = normalizeDiamondSettings(old.settings);
      expect(n.mods.roomEffects, label).toMatchObject({ enabled: false, params: { label: true, warmupFrames: 90 } });
      expect(n.mods.greatArmor, label).toMatchObject({ enabled: true, params: { roomEffect: 'windy' } });
    }
    // a record at its defaults and off (an old link that only carried it along): no warning
    expect(decodeDiamondLink({ ds: '1', dso: oldDso(oldRecord('roomEffects', false), ga), dsdbg: null }).warnings).toEqual([]);
    // an older link still (Windy / bouncy arenas without the appended parameter) has nothing to warn about
    const short = oldRecord('roomEffects', false);
    short.splice(short.length - 1, 1);
    short[1]!--;
    expect(decodeDiamondLink({ ds: '1', dso: oldDso(short, ga), dsdbg: null }).warnings).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe('room-effect label: engine on a synthetic ROM', () => {
  it('on (always): slot, hook 14, the option flag and the three string entries pointing at "Windy", "Bouncy", "Windy and bouncy"', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, arenas({ creakingSkull: 'windy', manticore: 'bouncy' }), { seed: 5 });
    expect(labelWritten(r)).toBe(true);
    expect(hookEntry(r.rom, 14)).toBe(sym('lbl_frame') | 1);
    expect(r.rom[sym('lbl_opts') - GBA + LBL_OPT.flags]).toBe(LBL_FLAG.on);
    const ptrs = [0, 1, 2].map((k) => u32(r.rom, SITE.start - GBA + 4 * k));
    expect(ptrs).toEqual([sym('lbl_str_windy'), sym('lbl_str_bouncy'), sym('lbl_str_both')]);
    expect(ptrs.map((p) => gameString(r.rom, p))).toEqual([LBL_TEXT.windy, LBL_TEXT.bouncy, LBL_TEXT.both]);
    // through GetStringByIndex's table with the USA section (0): id 0x785 + mode - 1
    for (const mode of [1, 2, 3]) expect(gameString(r.rom, u32(r.rom, LBL_STRING_TABLE + 4 * labelStringId(mode)! - GBA))).toBe([LBL_TEXT.windy, LBL_TEXT.bouncy, LBL_TEXT.both][mode - 1]);
    // every write of the label module lies in its slot or its site
    const own = [...DS_LAYOUT.modules.roomEffectsLabel!.rom, SITE];
    for (const w of r.writes.filter((x) => x.owner === 'roomEffectsLabel')) expect(own.some((x) => w.start >= x.start && w.endExclusive <= x.endExclusive)).toBe(true);
    expect(r.spoiler.find((l) => l.startsWith('  Room effects:'))).toMatch(/; text "Windy" \/ "Bouncy" when the effect starts \(once per entry\)$/);
  });

  it("follows the room-effect module: a challenge's arena effect brings it (its owner retired: the label always on); no arena effect, no label", () => {
    const ga = diamondLayer.apply(synthetic(), arenas({ greatArmor: 'windy' }), { seed: 3 });
    expect(labelWritten(ga)).toBe(true);
    expect(hookEntry(ga.rom, 14)).toBe(sym('lbl_frame') | 1);
    // the arena effect off: no code at all (the challenge's swarm is off too: header and credits only)
    const csOff = arenas({ creakingSkull: 'off' });
    expect([...new Set(diamondLayer.apply(synthetic(), csOff, { seed: 3 }).writes.map((w) => w.owner))].sort()).toEqual(['credits', 'header']);
    const csOn = diamondLayer.apply(synthetic(), arenas({ creakingSkull: 'bouncy' }), { seed: 3 });
    expect(csOn.writes.some((w) => w.owner === 'roomEffects')).toBe(true);
    expect(labelWritten(csOn)).toBe(true);
    // no mod at all; the retired owner switched on with the label off: nothing either
    expect(diamondLayer.apply(synthetic(), { enabled: true }, { seed: 3 }).writes).toEqual([]);
    expect(diamondLayer.apply(synthetic(), setDiamondParam(setDiamondModEnabled({ enabled: true }, 'roomEffects', true), 'roomEffects', 'label', false), { seed: 3 }).writes).toEqual([]);
  });

  it('a public build without the room-effect module: the challenge leaves out its arena effect and the label', () => {
    const stub = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/roomEffects.json'), 'utf8')) as DsModuleTemplates;
    const pub = createDiamondLayer({ templates: { ...DS_TEMPLATES, roomEffects: stub } });
    const r = pub.apply(synthetic(), arenas({ greatArmor: 'windy' }), { seed: 3 });
    expect(r.writes.some((w) => w.owner === 'roomEffects' || w.owner === 'roomEffectsLabel')).toBe(false);
    expect(hookEntry(r.rom, 14)).toBe(0);
  });

  it('refuses (instead of overwriting) string-table entries another patch changed', () => {
    const rom = synthetic();
    rom[SITE.start - GBA] ^= 1;
    expect(() => diamondLayer.apply(rom, arenas({ creakingSkull: 'windy' }), { seed: 5 })).toThrow(/rmLabelStrs/);
    // with no arena effect the entries are not DiamondSoul's: no refusal
    expect(() => diamondLayer.apply(rom, arenas({ creakingSkull: 'off' }), { seed: 5 })).not.toThrow();
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('room-effect label on the real ROM (AOS_ROM)', () => {
  it('the French entries hold the vanilla words in the clean ROM and in pipeline outputs (both orders); the label points them at its strings', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    expect([0, 1, 2].map((k) => u32(clean, SITE.start - GBA + 4 * k))).toEqual(VANILLA_WORDS);
    // the strings these entries point to in the clean ROM are French area names (text the USA build never selects)
    expect(gameString(clean, VANILLA_WORDS[0]!)).toBe('Zone interdite');
    const fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const qol = createQolEngine();
    for (const order of ['qol-then-fuse', 'fuse-then-qol'] as const) {
      const s: CombinedSettings = { ...plainPreset('CopperSoul2026'), order };
      s.fuse.seed = 424242;
      const plain = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      expect([0, 1, 2].map((k) => u32(plain.rom, SITE.start - GBA + 4 * k)), order).toEqual(VANILLA_WORDS);
      const r = await generateCombined(clean, { ...s, diamond: arenas({ creakingSkull: 'windy', manticore: 'bouncy' }) }, { fuse, qol }, { identity, diamondTest: false });
      expect([0, 1, 2].map((k) => gameString(r.rom, u32(r.rom, SITE.start - GBA + 4 * k))), order).toEqual([LBL_TEXT.windy, LBL_TEXT.bouncy, LBL_TEXT.both]);
      expect(r.spoiler).toContain('text "Windy" / "Bouncy" when the effect starts (once per entry)');
    }
  }, 600_000);
});
