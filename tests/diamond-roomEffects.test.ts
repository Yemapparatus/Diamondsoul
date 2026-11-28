// DiamondSoul windy / bouncy arenas: the shared room-effect module behind the Creaking Skull, Manticore, Great Armor
// and Big Golem challenges (docs/DIAMONDSOUL-DESIGN.md 3.2, 3.7). Its own switch, Windy / bouncy arenas (mod
// "roomEffects"), and the Legion and Balore challenges are retired since 2026-10-22: the module is written for the four
// challenges, with its shared settings at their defaults (the flag mapping is tested through the pure functions):
//   * one layout for the ROM code (src-asm/diamond/roomEffects), the engine (mods/roomEffects.ts) and the emulator
//     scripts (tools/emu/scripts/roomEffects-lib.mjs); the third-party-derived template lives in vendor/diamond and
//     the public build gets the stub (the mod is then refused, a challenge leaves the arena effect out);
//   * the patch-time rolls (per boss, per seed, from the module owner's stream), the option block and the spoiler line;
//   * the engine writes only the core, the module's slot, hook 1, the two core sites, the header and the credits;
//   * with AOS_ROM: the intro entity Balore's check relies on is where the engine expects it in the clean ROM and in
//     real pipeline outputs (Fuse CopperSoul2026 + QoL in both orders, Fuse AreaExpert alone; boss shuffle, area and
//     enemy randomizers), the module changes only its ranges there and never a byte Fuse or the QoL changed, also
//     together with Hard-mode Death and with the palette mod; generateCombined names the file _(ds) and prints the
//     spoiler line.
// The emulator test (wind cycle, jump drift, bounces, gating, stop at the kill) is tools/emu/scripts/roomEffects-smoke.mjs.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, DsBoss, FuseEngine, PaletteProvider, QolEngine } from '../src/engines/types';
import {
  DS_BOSSES,
  MARKER_TABLE,
  MARKER_TABLE_LEN,
  arenaView,
  dsBoss,
  generateCombined,
  identifyRom,
  setDiamondBossParam,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, createDiamondLayer, diamondLayer, dsRng, hexBytes, type DsModuleTemplates } from '../src/engines/diamond/index';
import {
  RM_FLAG,
  RM_INTRO_ENTITIES,
  RM_MAGIC,
  RM_MODE,
  RM_OPT,
  RM_PHASES,
  RM_RAM,
  resolveRoomEffects,
  roomEffectFlags,
  roomEffectIntroList,
  roomEffectModes,
  roomEffectShared,
} from '../src/engines/diamond/mods/roomEffects';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { createPaletteProvider } from '../src/engines/palette/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** The four boss challenges, the only owners of an arena effect since 2026-10-22. */
const CHALLENGES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'] as const;

/** DiamondSoul settings: each listed challenge on with its arena effect (its swarm off), plus extra mods. */
function settings(effects: Partial<Record<DsBoss, string>>, extra: (d: DiamondSettings) => DiamondSettings = (d) => d): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  for (const m of CHALLENGES) {
    const e = effects[m];
    if (!e) continue;
    d = setDiamondModEnabled(d, m, true);
    d = setDiamondParam(d, m, 'swarm', 'off');
    d = setDiamondParam(d, m, 'roomEffect', e);
  }
  return extra(d);
}
/** The retired switches with an arena effect for other bosses (Windy / bouncy arenas' grid, the Legion and Balore challenges): never read. */
const retiredToo = (d: DiamondSettings): DiamondSettings => {
  let x = setDiamondModEnabled(d, 'roomEffects', true);
  for (const b of ['creakingSkull', 'death', 'chaos'] as const) x = setDiamondBossParam(x, 'roomEffects', 'bosses', b, 'bouncy');
  x = setDiamondParam(x, 'roomEffects', 'warmupFrames', 30);
  x = setDiamondParam(setDiamondModEnabled(x, 'balore', true), 'balore', 'roomEffect', 'windy');
  return setDiamondParam(setDiamondModEnabled(x, 'legion', true), 'legion', 'roomEffect', 'windy');
};
const optsAddr = () => DS + parseInt(DS_TEMPLATES.roomEffects!.symbols.rm_opts!, 16);
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
function decodeOpts(rom: Uint8Array) {
  const o = optsAddr() - GBA;
  return {
    flags: rom[o + RM_OPT.flags]!,
    warmup: u16(rom, o + RM_OPT.warmup),
    modes: [...rom.subarray(o + RM_OPT.modes, o + RM_OPT.modes + RM_OPT.modeCount)],
    intro: Array.from({ length: RM_OPT.introCount }, (_, i) => u32(rom, o + RM_OPT.intro + 4 * i)),
  };
}
const modeOf = (rom: Uint8Array, boss: DsBoss) => decodeOpts(rom).modes[dsBoss(boss)!.flagBit]!;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const r2 = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [
  // roomEffectsLabel: the "Windy" / "Bouncy" text label, written with the module while its shared `label` is on (default)
  ...['header', 'credits', 'core', 'roomEffects', 'roomEffectsLabel'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(r2)),
  r2(DS_LAYOUT.sites.frameHook!),
  r2(DS_LAYOUT.sites.inputStamp!),
  r2(DS_LAYOUT.sites.rmLabelStrs!),
];

// ------------------------------------------------------------------------------------------------ layout
describe('room effects: one layout for the ROM code, the engine and the emulator scripts', () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/roomEffects/room_effects.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);

  it('room_effects.asm constants = RM_OPT / RM_FLAG / RM_MODE / RM_RAM / RM_PHASES', () => {
    expect([eq.RMC_FLAGS, eq.RMC_WARMUP, eq.RMC_MODES, eq.RMC_WIND_START, eq.RMC_INTRO, eq.RMC_INTRO_COUNT, eq.RMC_SIZE]).toEqual([
      RM_OPT.flags, RM_OPT.warmup, RM_OPT.modes, RM_OPT.windStart, RM_OPT.intro, RM_OPT.introCount, RM_OPT.size,
    ]);
    expect(eq.RMC_T_LEFT! - eq.RMC_MODES!).toBe(RM_OPT.modeCount);
    expect({ dust: eq.RMF_DUST, holdJump: eq.RMF_HOLDJUMP, doubleJumpCancel: eq.RMF_DJCANCEL, bossCheck: eq.RMF_BOSSCHECK }).toEqual(RM_FLAG);
    expect({ windy: eq.RM_M_WINDY, bouncy: eq.RM_M_BOUNCY, pick: eq.RM_M_PICK }).toEqual(RM_MODE);
    const ram: Record<string, string> = {
      boss: 'RM_BOSS', mode: 'RM_MODE', active: 'RM_ACTIVE', phase: 'RM_PHASE', prevAir: 'RM_PREVAIR', bTimer: 'RM_BTIMER', bFrames: 'RM_BFRAMES', down: 'RM_DOWN',
      list: 'RM_LIST', scan: 'RM_SCAN', timer: 'RM_TIMER', prevVy: 'RM_PREVVY', delta: 'RM_DELTA', lastFrame: 'RM_LASTFRAME', magic: 'RM_MAGIC', frames: 'RM_NFRAMES',
      bounces: 'RM_NBOUNCE', dust: 'RM_NDUST', visits: 'RM_NVISIT', landVy: 'RM_LANDVY', size: 'RM_RAM_SIZE',
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[v], v).toBe((RM_RAM as Record<string, number>)[k]);
    expect(eq.RM_MAGIC_VALUE).toBe(RM_MAGIC);
    expect([eq.RM_PH_OFF, eq.RM_PH_CALM, eq.RM_PH_LEFT, eq.RM_PH_RIGHT, eq.RM_PH_PAUSED]).toEqual(RM_PHASES.map((_, i) => i));
    // the RAM block = layout.json's, and fits it
    const block = DS_LAYOUT.modules.roomEffects!.ram[0]!;
    expect(block.start).toBe(RM_RAM.base);
    expect(block.endExclusive - block.start).toBe(RM_RAM.size);
  });

  it('the emulator scripts read the same RAM offsets', async () => {
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/roomEffects-lib.mjs')).href)) as Any;
    expect(lib.DS_RAM + lib.RM.base).toBe(RM_RAM.base);
    for (const k of Object.keys(lib.RM).filter((x) => x !== 'base')) expect(lib.RM[k], k).toBe((RM_RAM as Record<string, number>)[k]);
    expect(lib.RM_PHASES).toEqual([...RM_PHASES]);
    for (const b of DS_BOSSES) {
      expect(lib.ENEMY_IDS[b.id], b.id).toBe(b.enemyId);
      expect(lib.FLAG_BITS[b.id], b.id).toBe(b.flagBit);
    }
  });

  it('the template: frame hook 1, the option block, the slot, its relocations; vendor-gated with a public stub', () => {
    const t = DS_TEMPLATES.roomEffects!;
    expect(t.placeholder).toBeFalsy();
    expect(t.stub).toBeFalsy();
    expect(t.frameHook).toEqual({ index: 1, label: 'rm_frame' });
    expect(parseInt(t.symbols.rm_opts_end!, 16) - parseInt(t.symbols.rm_opts!, 16)).toBe(RM_OPT.size);
    const code = t.templates.re_code!;
    expect(code.site).toBe('DS+0x1000');
    expect(code.len).toBeLessThanOrEqual(0x1000);
    expect(parseInt(t.symbols.rm_end!, 16)).toBeLessThanOrEqual(0x2000);
    // holes: the option block pointer, the RAM block and the core's PRNG; nothing else moves
    expect([...code.hex.matchAll(/\{[^}]+\}/g)].map((m) => m[0]).sort()).toEqual(['{bl(ds:core.ds_prng)}', '{u32(ds:roomEffects.rm_opts)}', '{u32(dsram+0x100)}']);
    const vendor = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/diamond/roomEffects.json'), 'utf8'));
    const stub = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/roomEffects.json'), 'utf8'));
    expect(vendor.sourceSha256).toBe(stub.sourceSha256);
    expect(stub.stub).toBe(true);
    expect(stub.templates).toEqual({});
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor/diamond/availability.json'), 'utf8')).modules.roomEffects).toBe('included');
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/availability.json'), 'utf8')).modules.roomEffects).toBe('stub');
    // the source credits its author
    expect(fs.readFileSync(path.join(ROOT, 'src-asm/diamond/roomEffects/room_effects.asm'), 'utf8')).toMatch(/Xanthus/);
  });
});

// ------------------------------------------------------------------------------------------------ rolls
describe('room effects: per-boss rolls, modes, flags', () => {
  const arena = (d: DiamondSettings) => arenaView(d);
  const rng = (seed: number) => (boss: DsBoss) => dsRng(`roomEffects/boss/${boss}`, seed);

  it('fixed effects, both (test) and the per-entry pick (test)', () => {
    const rows = resolveRoomEffects(arena(settings({ creakingSkull: 'windy', manticore: 'bouncy', greatArmor: 'both' })), rng(1), false);
    expect(rows.map((r) => [r.boss, r.effect, r.mode, r.rolled, r.owner])).toEqual([
      ['creakingSkull', 'windy', 1, false, 'creakingSkull'],
      ['manticore', 'bouncy', 2, false, 'manticore'],
      ['greatArmor', 'both', 3, false, 'greatArmor'],
    ]);
    // the per-entry pick is a shared test switch of the retired owner: tested through the pure function
    const pe = resolveRoomEffects(arena(settings({ bigGolem: 'random' })), rng(1), true);
    expect(pe).toMatchObject([{ boss: 'bigGolem', effect: 'perEntry', mode: 0x83, rolled: false }]);
    const modes = roomEffectModes(rows);
    expect(modes[11]).toBe(1); // Creaking Skull = BossFlags bit 11
    expect(modes[10]).toBe(2); // Manticore = bit 10
    expect(modes[15]).toBe(3); // Great Armor = bit 15
    expect(modes.filter(Boolean)).toHaveLength(3);
  });

  it('"windy or bouncy" is rolled per boss and seed from roomEffects/boss/<boss>, independent of every other setting', () => {
    const d = settings({ creakingSkull: 'random', greatArmor: 'random', bigGolem: 'random' });
    const seen = new Set<number>();
    for (let seed = 0; seed < 40; seed++) {
      const rows = resolveRoomEffects(arena(d), rng(seed), false);
      expect(rows.map((r) => r.boss)).toEqual(['creakingSkull', 'greatArmor', 'bigGolem']);
      for (const r of rows) {
        expect(r.rolled).toBe(true);
        expect(r.mode).toBe(dsRng(`roomEffects/boss/${r.boss}`, seed).int(2) === 0 ? 1 : 2);
        seen.add(r.mode);
      }
      // another challenge switched on does not move the three rolls
      const more = resolveRoomEffects(arena(settings({ creakingSkull: 'random', manticore: 'windy', greatArmor: 'random', bigGolem: 'random' })), rng(seed), false);
      for (const b of ['creakingSkull', 'greatArmor', 'bigGolem']) expect(more.find((r) => r.boss === b)!.mode).toBe(rows.find((r) => r.boss === b)!.mode);
    }
    expect([...seen].sort()).toEqual([1, 2]);
  });

  it('the retired switches are never read: no arena effect for Death, Chaos, Legion or Balore, and the challenge keeps its own', () => {
    const rows = resolveRoomEffects(arena(settings({ creakingSkull: 'windy' }, retiredToo)), rng(1), false);
    expect(rows.map((r) => [r.boss, r.effect, r.owner])).toEqual([['creakingSkull', 'windy', 'creakingSkull']]);
    expect(resolveRoomEffects(arena(retiredToo({ enabled: true })), rng(1), false)).toEqual([]);
  });

  it('shared switches -> option flags', () => {
    expect(roomEffectFlags(roomEffectShared({}))).toBe(RM_FLAG.dust | RM_FLAG.holdJump | RM_FLAG.doubleJumpCancel | RM_FLAG.bossCheck);
    expect(roomEffectFlags(roomEffectShared({ dust: false, holdJumpBounce: false, doubleJumpCancel: false }))).toBe(RM_FLAG.bossCheck);
    expect(roomEffectFlags(roomEffectShared({ stopAtKill: false }))).toBe(RM_FLAG.dust | RM_FLAG.holdJump | RM_FLAG.doubleJumpCancel);
    expect(roomEffectShared({ warmupFrames: 600 }).warmupFrames).toBe(600);
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('room effects: engine on a synthetic ROM', () => {
  const synthetic = () => {
    const rom = new Uint8Array(0x800000);
    for (const m of ['core', 'roomEffectsLabel']) for (const e of Object.values(DS_TEMPLATES[m]!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
    return rom;
  };

  it('writes the core, the module slot, hook 1, the core sites, the text label (slot, hook 14, its string entries), the header and the credits, nothing else', () => {
    const rom = synthetic();
    const r = diamondLayer.apply(rom, settings({ creakingSkull: 'windy', manticore: 'bouncy' }), { seed: 5 });
    expect([...new Set(r.writes.map((w) => w.owner))].sort()).toEqual(['core', 'credits', 'header', 'roomEffects', 'roomEffectsLabel']);
    for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const table = DS + parseInt(DS_TEMPLATES.core!.symbols.ds_hook_table!, 16) - GBA;
    expect(u32(r.rom, table + 4)).toBe((DS + parseInt(DS_TEMPLATES.roomEffects!.symbols.rm_frame!, 16)) | 1);
    expect(u32(r.rom, table)).toBe(0); // no gym
    const o = decodeOpts(r.rom);
    // the shared settings at their defaults (their owner, Windy / bouncy arenas, is retired)
    expect(o.flags).toBe(RM_FLAG.dust | RM_FLAG.holdJump | RM_FLAG.doubleJumpCancel | RM_FLAG.bossCheck);
    expect(o.warmup).toBe(90);
    expect(o.modes[11]).toBe(RM_MODE.windy);
    expect(o.modes[10]).toBe(RM_MODE.bouncy);
    expect(o.modes.filter(Boolean)).toHaveLength(2);
    expect(o.intro).toEqual([0, 0, 0, 0]); // the synthetic ROM has no Balore intro literal
    expect(r.spoiler).toContain(
      '  Room effects: Creaking Skull windy, Manticore bouncy; starts 90 frames after the fight starts; dust on; hold jump to keep bouncing on; a double jump ends a bounce on; runs only while the boss is up (not before it wakes or during its intro; stops at the killing blow); text "Windy" / "Bouncy" when the effect starts (once per entry)',
    );
    expect(r.warnings).toEqual([]); // no Balore intro needed: Balore never has an arena effect now
    // the retired switches add nothing: the same ROM
    expect(Buffer.from(diamondLayer.apply(rom, settings({ creakingSkull: 'windy', manticore: 'bouncy' }, retiredToo), { seed: 5 }).rom).equals(Buffer.from(r.rom))).toBe(true);
    expect(r.credits.some((c) => c.startsWith('Xanthus:'))).toBe(true);
    // the Xanthus-derived constants come from the assembled block, untouched by the engine
    const tplBytes = hexBytes(DS_TEMPLATES.roomEffects!.templates.re_code!.hex.replace(/\{[^}]+\}/g, '00000000'));
    const optOff = parseInt(DS_TEMPLATES.roomEffects!.symbols.rm_opts!, 16) - 0x1000;
    expect([...r.rom.subarray(optsAddr() - GBA + 0x18, optsAddr() - GBA + 0x40)]).toEqual([...tplBytes.subarray(optOff + 0x18, optOff + 0x40)]);
  });

  it('a challenge with its arena effect off does not write the module; the retired switch alone writes nothing', () => {
    const r = diamondLayer.apply(synthetic(), settings({ creakingSkull: 'off' }), { seed: 1 });
    expect(r.writes.some((w) => w.owner === 'roomEffects' || w.owner === 'roomEffectsLabel')).toBe(false);
    expect(r.spoiler.some((l) => l.includes('Creaking Skull challenge: the swarm and the arena effect are both off'))).toBe(true);
    const retired = diamondLayer.apply(synthetic(), retiredToo({ enabled: true }), { seed: 1 });
    expect(retired.writes).toEqual([]);
  });

  it("the challenges' arena effects go through the shared module (its owner off: the shared defaults)", () => {
    const r = diamondLayer.apply(synthetic(), settings({ creakingSkull: 'off', manticore: 'bouncy', greatArmor: 'random', bigGolem: 'windy' }), { seed: 424242 });
    const ga = dsRng('roomEffects/boss/greatArmor', 424242).int(2) === 0 ? 1 : 2;
    expect(modeOf(r.rom, 'greatArmor')).toBe(ga);
    expect(modeOf(r.rom, 'bigGolem')).toBe(1);
    expect(modeOf(r.rom, 'creakingSkull')).toBe(0);
    expect(modeOf(r.rom, 'manticore')).toBe(2);
    expect(modeOf(r.rom, 'balore')).toBe(0);
    expect(r.spoiler.find((l) => l.startsWith('  Room effects:'))).toMatch(new RegExp(`^  Room effects: Manticore bouncy, Great Armor ${ga === 1 ? 'windy' : 'bouncy'} \\(rolled per seed\\), Big Golem windy;`));
    expect(decodeOpts(r.rom).warmup).toBe(90);
  });

  it('a public build without the permission: a challenge leaves its arena effect out (the retired switch is never on)', () => {
    const stub = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/roomEffects.json'), 'utf8')) as DsModuleTemplates;
    const pub = createDiamondLayer({ templates: { ...DS_TEMPLATES, roomEffects: stub } });
    // (Windy / bouncy arenas, refused there before, is retired: switched on it stays off, nothing is refused or written)
    expect(pub.apply(synthetic(), retiredToo({ enabled: true }), { seed: 1 }).writes).toEqual([]);
    const r = pub.apply(synthetic(), settings({ creakingSkull: 'random' }), { seed: 1 });
    expect(r.warnings.some((w) => w.includes('Creaking Skull challenge: roomEffects is not included in this build'))).toBe(true);
    expect(r.writes.some((w) => w.owner === 'roomEffects' || w.owner === 'roomEffectsLabel' || w.owner === 'core')).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('room effects on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: PaletteProvider;
  const bases: { name: string; settings: CombinedSettings; rom: Uint8Array; filename: string }[] = [];
  const ALL: Partial<Record<DsBoss, string>> = { creakingSkull: 'windy', manticore: 'bouncy', greatArmor: 'random', bigGolem: 'random' };

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });
    const cs: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'fuse-then-qol' }; // the preset applies QoL first
    cs.fuse.seed = 424242;
    const rev: CombinedSettings = { ...plainPreset('CopperSoul2026'), order: 'qol-then-fuse' };
    rev.fuse.seed = 777;
    const ae = plainPreset('fuse:AreaExpert');
    ae.fuse.seed = 4242;
    for (const [name, s] of [
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242', cs],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', rev],
      ['Fuse AreaExpert (no QoL), seed 4242', ae],
    ] as const) {
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 600_000);

  it("Balore's intro entity: the literal that installs BaloreCutscene is in place (clean ROM and every output)", () => {
    for (const rom of [clean, ...bases.map((b) => b.rom)]) {
      const l = roomEffectIntroList((a) => u32(rom, a - GBA));
      expect(l).toEqual({ updates: RM_INTRO_ENTITIES.map((e) => e.update), missing: [] });
    }
    expect(RM_INTRO_ENTITIES).toEqual([expect.objectContaining({ boss: 'balore', update: 0x080b6881, literal: 0x080b67c4 })]);
  });

  it('clean ROM, every challenge: only the allocated ranges change; option block as configured', () => {
    const r = diamondLayer.apply(clean, settings(ALL), { seed: 99, cleanRom: clean });
    for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), a.toString(16)).toBe(true);
    const o = decodeOpts(r.rom);
    expect(o.intro).toEqual([0x080b6881, 0, 0, 0]);
    for (const row of resolveRoomEffects(arenaView(settings(ALL)), (b) => dsRng(`roomEffects/boss/${b}`, 99), false)) expect(o.modes[dsBoss(row.boss)!.flagBit], row.boss).toBe(row.mode);
    expect(o.modes.filter(Boolean)).toHaveLength(4);
    // the frame hook and the stamp stub point into the core
    expect(u32(r.rom, 0x08043104 - GBA)).toBe((DS + parseInt(DS_TEMPLATES.core!.symbols.ds_dispatch!, 16)) | 1);
  });

  it('pipeline outputs: only the allocated ranges change, never a byte Fuse or the QoL changed; with Hard-mode Death too', () => {
    const deathToo = (d: DiamondSettings) => setDiamondParam(setDiamondModEnabled(d, 'deathSickles', true), 'deathSickles', 'level', 'hardest');
    const allowedBoth = [...ALLOWED, r2(DS_LAYOUT.sites.deathMaskNormal!), r2(DS_LAYOUT.sites.deathMaskHard!)];
    for (const b of bases) {
      for (const [label, d, allowed] of [
        ['room effects', settings(ALL), ALLOWED],
        ['room effects + Hard-mode Death', settings(ALL, deathToo), allowedBoth],
      ] as const) {
        const r = diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean });
        for (const a of diff(b.rom, r.rom)) expect(inside(a, allowed), `${b.name} ${label} ${a.toString(16)}`).toBe(true);
        for (const w of r.writes) for (let a = w.start; a < w.endExclusive; a++) expect(b.rom[a - GBA], `${b.name} ${label} ${w.owner} ${a.toString(16)}`).toBe(clean[a - GBA]);
        // deterministic
        expect(Buffer.from(diamondLayer.apply(b.rom, d, { seed: b.settings.fuse.seed, cleanRom: clean }).rom).equals(Buffer.from(r.rom))).toBe(true);
      }
    }
  });

  it('DiamondSoul on with only a challenge that is off and the retired switches leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      const d: DiamondSettings = setDiamondParam(retiredToo({ enabled: true }), 'creakingSkull', 'roomEffect', 'windy');
      const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
      expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
      expect(r.filename).toBe(b.filename);
    }
  }, 600_000);

  it('through generateCombined (the real mods): _(ds), the spoiler line, markers recomputed; with the palette mod too', async () => {
    const own = settings({ creakingSkull: 'windy', manticore: 'random', greatArmor: 'bouncy' });
    for (const b of bases) {
      const r = await generateCombined(clean, { ...b.settings, diamond: own }, { fuse, qol }, { identity, diamondTest: false });
      expect(r.filename).toBe(b.filename.replace('.gba', '_(ds).gba'));
      const m = dsRng('roomEffects/boss/manticore', b.settings.fuse.seed).int(2) === 0 ? 'windy' : 'bouncy';
      expect(r.spoiler).toContain(`  Room effects: Creaking Skull windy, Manticore ${m} (rolled per seed), Great Armor bouncy; starts 90 frames after the fight starts;`);
      const markers = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const; // MARKER_TABLE is a file offset
      for (const a of diff(b.rom, r.rom)) expect(inside(a, [...ALLOWED, markers]), `${b.name} ${a.toString(16)}`).toBe(true);
    }
    // the palette mod (cosmetic, merged before DiamondSoul): DiamondSoul still changes only its ranges
    const s: CombinedSettings = { ...bases[0]!.settings, palette: 'symphony' };
    const palBase = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol, palette }, { identity });
    const palDs = await generateCombined(clean, { ...s, diamond: own }, { fuse, qol, palette }, { identity, diamondTest: false });
    const markers = [GBA + MARKER_TABLE, GBA + MARKER_TABLE + MARKER_TABLE_LEN] as const;
    const d = diff(palBase.rom, palDs.rom);
    expect(d.length).toBeGreaterThan(0);
    for (const a of d) expect(inside(a, [...ALLOWED, markers]), `palette ${a.toString(16)}`).toBe(true);
  }, 600_000);
});
