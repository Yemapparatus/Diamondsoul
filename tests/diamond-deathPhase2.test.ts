// DiamondSoul "Death's second form", the two test builds (2026-10-20 play-test feedback): Death phase 2: double (mod
// deathPhase2Double) and Death phase 2: +25% speed (mod deathPhase2Speed), both RETIRED as switches on 2026-10-22
// (Death's second-form challenge is Death phase 2: sickles, which keeps their module and is tested in
// diamond-deathPhase2Sickles.test.ts), one shared module deathPhase2 (src-asm/diamond/deathPhase2/death_phase2.asm,
// frame hook 13, slot 0x087C6000, RAM 0x0203F700, no vanilla site). Research: docs/re/diamond/bosses.md 6.1.
// Their code stays (as Double Balore (second round)'s did): the layout, template, option bytes and spoilers are still
// tested; settings that switch them on are kept off, so the engine never applies them.
//   * one layout for the ROM code, the engine (mods/deathPhase2*.ts) and the emulator scripts
//     (tools/emu/scripts/deathPhase2-smoke.mjs); the templates (our own code, no site, only core calls ds_spawn and
//     ds_call_r1); Death's constants equal the asm's;
//   * the option block: the double's bytes and the speed's bytes are disjoint, so the two combine in any order; the
//     second Death's HP share of the second-form HP read from his create; the k-of-8 frame masks and the second Death's
//     phase offset; the spoiler lines; nothing rolled;
//   * the registry entries (codes 21 / 22, experimental, Death's gym target), retired: never on, in no preset (their
//     two dev test presets are gone);
//   * the engine: settings that switch them on write nothing; Death's checks (readDeath) refuse a changed Death;
//   * with AOS_ROM: Death on the clean ROM and in pipeline outputs (Fuse never changes his code; his second-form HP is
//     2444 whatever the stat randomizer rolled); DiamondSoul with these switches on or off changes nothing.
// (The emulator runs of 2026-10-20, double and +25 % speed, are a manual run of tools/emu/scripts/deathPhase2-smoke.mjs
// on ROMs built before the retirement; docs/DIAMONDSOUL.md "Death's second form".)
// Nothing derived from the ROM is written into the project (emulator files go to a temporary directory).

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine } from '../src/engines/types';
import { generateCombined, identifyRom, setDiamondModEnabled, setDiamondParam, type RomIdentity } from '../src/core';
import { DIAMOND_PRESETS, activeDiamondMods, dsMod, dsModStatus, normalizeDiamondSettings } from '../src/core/diamond';
import { DS_LAYOUT, DS_TEMPLATES, DiamondError, diamondLayer, hexBytes } from '../src/engines/diamond/index';
import { DEATH, DEATH_GFX, DP_MUX, DP_OPT, DP_PATTERNS, DP_RAM, DP_SPAWN_RECORD, DP_SPAWN_UID, DP_STATES, DP_STATUS, DP_TUNING, ENEMY_RECORD, ENEMY_TABLE, REWARD_UPDATES, dpPattern, dpSpread, readDeath } from '../src/engines/diamond/mods/deathPhase2';
import { dpCopyHp, dpDoubleBytes, dpDoubleSpoiler } from '../src/engines/diamond/mods/deathPhase2Double';
import { deathPhase2Speed, dpSpeedBytes, dpSpeedSpoiler } from '../src/engines/diamond/mods/deathPhase2Speed';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const DS = 0x087b0000;
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const on = (mods: Record<string, Record<string, unknown>>, base: DiamondSettings = { enabled: true }): DiamondSettings => {
  let d = base;
  for (const [id, params] of Object.entries(mods)) {
    d = setDiamondModEnabled(d, id as never, true);
    for (const [k, v] of Object.entries(params)) d = setDiamondParam(d, id as never, k, v as never);
  }
  return d;
};
const T = () => DS_TEMPLATES.deathPhase2!;
const w32 = (rom: Uint8Array, a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);

/** A blank 8 MiB image with the core's EXPECT bytes, Death's enemy entry and the words of his code this module checks. */
function synthetic(hp = 2444): Uint8Array {
  const rom = new Uint8Array(0x800000);
  for (const e of Object.values(DS_TEMPLATES.core!.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const e = ENEMY_TABLE + DEATH.id * ENEMY_RECORD;
  w32(rom, e, DEATH.create);
  w32(rom, e + 4, DEATH.update);
  rom.set([4444 & 255, 4444 >>> 8], e + 0x0c - GBA);
  for (const [k, at] of Object.entries(DEATH.literals)) w32(rom, at, DEATH[k as keyof typeof DEATH.literals]);
  w32(rom, DEATH.hpLiteral, hp);
  return rom;
}

// ------------------------------------------------------------------------------------------------ layout
describe("Death's second form: one layout for the ROM code, the engine and the emulator scripts", () => {
  const asm = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/deathPhase2/death_phase2.asm'), 'utf8');
  const eq: Record<string, number> = {};
  for (const m of asm.matchAll(/^([A-Z][A-Z0-9_]*)\s+equ\s+(0x[0-9A-Fa-f]+|\d+)/gm)) eq[m[1]!] = Number(m[2]);
  const labels: Record<string, number> = {};
  for (const m of asm.matchAll(/^\.definelabel\s+(\w+),\s+(0x[0-9A-Fa-f]+)/gm)) labels[m[1]!] = Number(m[2]);

  it('death_phase2.asm constants = DP_OPT / DP_RAM / states / status codes; RAM inside layout.json; Death = DEATH', () => {
    const opt: Record<string, number> = {
      DPO_DOUBLE: DP_OPT.double, DPO_PATTERN: DP_OPT.pattern, DPO_PCT: DP_OPT.pct, DPO_MARGIN: DP_OPT.margin, DPO_COPYHP: DP_OPT.copyHp, DPO_DX: DP_OPT.dx,
      DPO_TRIES: DP_OPT.tries, DPO_RETRY: DP_OPT.retry, DPO_HP: DP_OPT.hp, DPO_PERCENT: DP_OPT.percent, DPO_SPREAD: DP_OPT.spread, DPO_SIZE: DP_OPT.size,
    };
    for (const [k, v] of Object.entries(opt)) expect(eq[k], k).toBe(v);
    const ram: Record<string, number> = {
      DPR_STATE: DP_RAM.state, DPR_STATUS: DP_RAM.status, DPR_TRIES: DP_RAM.tries, DPR_DELAY: DP_RAM.delay, DPR_COPY: DP_RAM.copy, DPR_ORIG: DP_RAM.orig,
      DPR_HELD: DP_RAM.held, DPR_PASSED: DP_RAM.passed, DPR_FIGHTS: DP_RAM.fights, DPR_ROBES: DP_RAM.robes, DPR_LASTPASS: DP_RAM.lastPass, DPR_CURFIX: DP_RAM.curFix,
      DPR_SIDE: DP_RAM.side, DPR_XBODY: DP_RAM.xBody, DPR_XPART: DP_RAM.xPart, DPR_XTRA: DP_RAM.xTotal, DPR_XFRAMES: DP_RAM.xFrames, DPR_SPAWNF: DP_RAM.spawnFrame,
      DPR_SIZE: DP_RAM.size,
    };
    for (const [k, v] of Object.entries(ram)) expect(eq[k], k).toBe(v);
    DP_STATES.forEach((s, i) => expect(eq[`DPS_${s.toUpperCase()}`], s).toBe(i));
    expect(DP_STATUS).toHaveLength(eq.DPST_COPYGONE! + 1);
    const block = DS_LAYOUT.modules.deathPhase2!.ram[0]!;
    expect(block.start).toBe(DP_RAM.base);
    expect(block.endExclusive - block.start).toBe(DP_RAM.size);
    expect(eq.DP_REC).toBe(0x18);
    expect(DP_SPAWN_RECORD).toBe(DS_LAYOUT.modules.core!.ram.find((r) => r.what.startsWith('spawn records'))!.start + 0x18);
    expect(DP_SPAWN_UID).toBe(0x3e);
    expect(eq.DP_ID).toBe(DEATH.id);
    expect(labels).toMatchObject({ DP_DeathUpdate: DEATH.update, DP_RobeUpdate: DEATH.robe, DP_ScytheUpdate: DEATH.scythe, DP_OverlayUpdate: DEATH.overlay, DP_SphereUpdate: DEATH.sphere });
    expect([eq.DP_ST_TRANSFORM, eq.DP_ST_FIRSTP2, eq.DP_ST_LASTP2, eq.DP_ST_DYING]).toEqual([DEATH.states.transform, DEATH.states.fightFirst, DEATH.states.fightLast, DEATH.states.dying]);
    // the page multiplexer (review finding DP2-DOUBLE-PAGED-GFX): its RAM fields after the module's own, inside the block
    expect(DP_MUX.base).toBe(DP_RAM.base + eq.DPR_MUX!);
    const mux: Record<string, number> = {
      DPM_FRAME: DP_MUX.frame, DPM_PAGE: DP_MUX.page, DPM_VSLOT: DP_MUX.vslot, DPM_TURN: DP_MUX.turn, DPM_OFF: DP_MUX.off, DPM_CONFLICTS: DP_MUX.conflicts,
      DPM_HIDDEN: DP_MUX.hidden, DPM_LOADS: DP_MUX.loads, DPM_WRAPS: DP_MUX.wraps, DPM_BOTH: DP_MUX.both, DPM_DASH: DP_MUX.dash,
    };
    for (const [k, v] of Object.entries(mux)) expect(eq[k], k).toBe(v);
    expect(eq.DPR_MUX! + DP_MUX.dash + 1).toBeLessThanOrEqual(DP_RAM.size);
    expect(eq.DPR_MUX).toBeGreaterThanOrEqual(DP_RAM.spawnFrame + 4);
    expect(labels).toMatchObject({ DP_DrawSprite: DEATH_GFX.drawSprite, DP_AfterImage: DEATH_GFX.afterimage });
    expect(eq.DP_SWAP_SUB).toBe(DEATH_GFX.swapSub);
    // the module claims no vanilla site and no trampoline: its only entry is the frame hook
    expect(DS_LAYOUT.modules.deathPhase2!.sites).toEqual([]);
    expect(DS_LAYOUT.modules.deathPhase2!.trampolines).toEqual([]);
    expect(DS_LAYOUT.modules.deathPhase2!.hook).toBe(13);
  });

  it('the emulator script reads the same RAM, ids and entities', async () => {
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/deathPhase2-smoke.mjs')).href)) as Any;
    expect(smoke.DP.ram).toBe(DP_RAM.base);
    expect(smoke.DP.uid).toBe(DP_SPAWN_UID);
    expect(smoke.DP).toMatchObject({ id: DEATH.id, flagBit: DEATH.flagBit, update: DEATH.update, robe: DEATH.robe, scythe: DEATH.scythe, overlay: DEATH.overlay, sphere: DEATH.sphere, sickle: DEATH.sickle });
    expect(smoke.DP.rewards).toEqual(REWARD_UPDATES);
    expect(smoke.DP.states).toEqual([...DP_STATES]);
    expect(smoke.DP.status).toEqual([...DP_STATUS]);
    const roms = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/deathPhase2-roms.mjs')).href)) as Any;
    expect(roms.parseBuild('vanilla:both+p50+s50')).toMatchObject({ base: 'vanilla', name: 'dp-vanilla-both+p50+s50', mods: { deathPhase2Double: { copyHpPercent: 50 }, deathPhase2Speed: { percent: '50' }, deathSickles: {} } });
    expect(roms.parseBuild('CopperSoul2026:base+nohard:7').mods).toEqual({});
    // the graphics check reads the multiplexer's RAM and Death's paged graphics where the module keeps them
    const gfx = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/deathPhase2-gfx.mjs')).href)) as Any;
    expect(gfx.DP_GFX.mux).toMatchObject({ base: DP_MUX.base, page: DP_MUX.page, vslot: DP_MUX.vslot, off: DP_MUX.off, conflicts: DP_MUX.conflicts, hidden: DP_MUX.hidden, loads: DP_MUX.loads, wraps: DP_MUX.wraps, both: DP_MUX.both });
    expect(gfx.DP_GFX).toMatchObject({ entry: DEATH_GFX.entry, drawSprite: DEATH_GFX.drawSprite, afterimage: DEATH_GFX.afterimage });
  });

  it('the template: frame hook 13, code and option block in the slot, only ds_spawn / ds_call_r1 of the core, RAM holes in its block', () => {
    const t = T();
    expect(t.frameHook).toEqual({ index: 13, label: 'dp_frame' });
    expect(Object.keys(t.templates)).toEqual(['deathphase2_code']);
    expect(Object.keys(t.expect)).toEqual([]);
    const slot = DS_LAYOUT.modules.deathPhase2!.rom[0]!;
    const code = t.templates.deathphase2_code!;
    expect(DS + parseInt(code.site.slice(3), 16)).toBe(slot.start);
    expect(slot.start + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(parseInt(t.symbols.dp_opts_end!, 16) - parseInt(t.symbols.dp_opts!, 16)).toBe(DP_OPT.size);
    const ramHoles = [...code.hex.matchAll(/\{u32\(dsram\+0x([0-9A-Fa-f]+)\)\}/g)];
    expect(ramHoles.length).toBeGreaterThan(0);
    for (const m of ramHoles) {
      const a = 0x0203f000 + parseInt(m[1]!, 16);
      expect((a >= DP_RAM.base && a < DP_RAM.base + DP_RAM.size) || a === DP_SPAWN_RECORD, a.toString(16)).toBe(true);
    }
    expect(new Set([...code.hex.matchAll(/\{bl\(ds:core\.(\w+)\)\}/g)].map((m) => m[1]))).toEqual(new Set(['ds_spawn', 'ds_call_r1', 'ds_call_r3'])); // ds_call_r3: the page multiplexer's FUN_0803B840 query
    // the template's own option-block defaults: both mods off
    const opts = hexBytes(code.hex.replace(/\{[^}]+\}/g, '00000000')).slice(parseInt(t.symbols.dp_opts!, 16) - parseInt(code.site.slice(3), 16));
    expect([opts[DP_OPT.double], opts[DP_OPT.pattern]]).toEqual([0, 0]);
  });
});

// ------------------------------------------------------------------------------------------------ option block, spoiler
describe("Death's second form: option bytes, frame masks, spoilers", () => {
  it('the double: its bytes (0 and 2..0x0B), the second Death\'s share of the second-form HP, the fixed tuning', () => {
    const b = dpDoubleBytes({ copyHpPercent: 100, secondFormHp: 2444 });
    expect([...b.head]).toEqual([1]);
    expect(b.body).toHaveLength(DP_OPT.hp + 2 - DP_OPT.pct);
    const at = (o: number) => o - DP_OPT.pct;
    expect(b.body[at(DP_OPT.pct)]).toBe(100);
    expect(b.body[at(DP_OPT.margin)]).toBe(DP_TUNING.margin);
    expect(u16(b.body, at(DP_OPT.copyHp))).toBe(2444);
    expect(u16(b.body, at(DP_OPT.dx))).toBe(96);
    expect([b.body[at(DP_OPT.tries)], b.body[at(DP_OPT.retry)]]).toEqual([3, 20]);
    expect(u16(b.body, at(DP_OPT.hp))).toBe(2444);
    expect(u16(dpDoubleBytes({ copyHpPercent: 55, secondFormHp: 2444 }).body, at(DP_OPT.copyHp))).toBe(1344);
    expect(dpCopyHp(5, 10)).toBe(1);
    expect(dpCopyHp(2444, 100)).toBe(2444);
  });

  it('the speed: k-of-8 masks (+25 % = 2 of 8 = 10 updates per 8 frames) and the second Death\'s phase offset between the first\'s', () => {
    expect(dpPattern(25)).toBe(0x11);
    expect(dpPattern(50)).toBe(0x55);
    expect(dpPattern(75)).toBe(0x77);
    expect(dpPattern(100)).toBe(0xff);
    expect(DP_PATTERNS.map((p, k) => [...Array(8).keys()].filter((i) => (p >> i) & 1).length === k)).toEqual(Array(9).fill(true));
    // the two Deaths' active phases are disjoint whenever they can be (k <= 4)
    for (const pc of [25, 50]) {
      const p = dpPattern(pc);
      const s = dpSpread(p);
      for (let f = 0; f < 8; f++) expect(((p >> f) & 1) && ((p >> ((f + s) & 7)) & 1), `${pc}% phase ${f}`).toBeFalsy();
    }
    expect(dpSpread(0x11)).toBe(2);
    expect(dpSpread(0x55)).toBe(1);
    expect(dpSpeedBytes(25)).toEqual({ pattern: 0x11, percent: 25, spread: 2 });
    expect(dpSpeedBytes(100)).toEqual({ pattern: 0xff, percent: 100, spread: 1 });
  });

  it('the spoiler lines spell out the share, the HP and the update rate; nothing rolled', () => {
    expect(dpDoubleSpoiler({ copyHpPercent: 100, secondFormHp: 2444 })).toBe(
      'Death phase 2 double (experimental): when Death turns into his second form, a second Death transforms 96 px beside him (away from Soma) with 100% of his second-form HP (2444 of 2444); one orb and one soul, after both are dead; nothing is rolled',
    );
    expect(dpSpeedSpoiler(25)).toBe(
      'Death phase 2 +25% speed (experimental): his second form, his scythe and its overlay get an extra update on 2 of every 8 frames (10 updates per 8 frames); his intro, first form, transformation and death run at normal speed; nothing is rolled',
    );
  });
});

// ------------------------------------------------------------------------------------------------ registry, presets
describe("Death's second form: registry entries, retired (2026-10-22)", () => {
  it('two experimental switches (codes 21, 22) at Death, retired: never on, in no preset; the speed\'s faster variants test-only', () => {
    const d = dsMod('deathPhase2Double')!;
    const s = dsMod('deathPhase2Speed')!;
    expect([d.code, s.code]).toEqual([21, 22]);
    for (const m of [d, s]) {
      expect(m).toMatchObject({ listItem: null, group: 'bosses', experimental: true, modules: ['deathPhase2'], gymTargets: ['death'] });
      expect(m.testOnly).toBeUndefined();
      expect(m.excludedBy).toBeUndefined();
      expect(m.retired).toMatch(/retired on 2026-10-22: Death's second-form challenge is Death phase 2: sickles now/);
      expect(dsModStatus(m.id).implemented).toBe(true);
    }
    expect(d.params.map((p) => p.id)).toEqual(['copyHpPercent']);
    expect(normalizeDiamondSettings({ enabled: true }).mods.deathPhase2Double.params).toEqual({ copyHpPercent: 100 });
    expect(normalizeDiamondSettings({ enabled: true }).mods.deathPhase2Speed.params).toEqual({ percent: '25' });
    const p = s.params[0]!;
    expect(p.kind === 'choice' && p.choices.filter((c) => !c.testOnly).map((c) => c.value)).toEqual(['25']);
    // never on: normalization keeps them off with their defaults, the active list leaves them out
    const both = on({ deathPhase2Double: { copyHpPercent: 50 }, deathPhase2Speed: { percent: '50' } });
    const n = normalizeDiamondSettings(both);
    expect(n.mods.deathPhase2Double).toEqual({ enabled: false, params: { copyHpPercent: 100 } });
    expect(n.mods.deathPhase2Speed).toEqual({ enabled: false, params: { percent: '25' } });
    expect(activeDiamondMods(both)).toEqual([]);
    // no preset has them; their two test presets are gone (Death's is "Test: Death phase 2 sickles")
    for (const x of DIAMOND_PRESETS) {
      expect(activeDiamondMods(x.settings()), x.id).not.toContain('deathPhase2Double');
      expect(activeDiamondMods(x.settings()), x.id).not.toContain('deathPhase2Speed');
    }
    expect(DIAMOND_PRESETS.map((x) => x.id)).not.toContain('test-death-phase2-double');
    expect(DIAMOND_PRESETS.map((x) => x.id)).not.toContain('test-death-phase2-speed');
    expect(DIAMOND_PRESETS.map((x) => x.id)).toContain('test-death-phase2-sickles');
  });
});

// ------------------------------------------------------------------------------------------------ engine
describe("Death's second form: the engine never applies the retired switches", () => {
  it('settings that still switch them on write nothing (no warning: they are simply off)', () => {
    const rom = synthetic();
    for (const d of [on({ deathPhase2Double: {} }), on({ deathPhase2Speed: {} }), on({ deathPhase2Speed: {}, deathPhase2Double: { copyHpPercent: 60 } })]) {
      const r = diamondLayer.apply(rom, d, { seed: 7, cleanRom: rom });
      expect(r.writes).toEqual([]);
      expect(r.rom).toBe(rom);
      expect(r.warnings).toEqual([]);
    }
  });

  it("the speed's apply (called directly) warns when a speed roll that still includes bosses is on too", () => {
    // the mod's own apply with a minimal API (the speed module itself needs a real ROM)
    const run = (applied: string[], settings: DiamondSettings) => {
      const warnings: string[] = [];
      const writes: [number, number[]][] = [];
      const api = {
        rom: synthetic(), params: { percent: '25' }, applied, settings: normalizeDiamondSettings(settings),
        writeAt: (_m: string, _l: string, o: number, b: ArrayLike<number>) => writes.push([o, [...Array.from(b)]]),
        spoiler: () => {}, warn: (w: string) => warnings.push(w), note: () => {},
      };
      deathPhase2Speed.apply(api as Any);
      return { warnings, writes };
    };
    const hasParam = dsMod('enemySpeed')!.params.some((p) => p.id === 'includeBosses' && !p.retired); // retired 2026-10-20: the roll never rolls bosses
    const withRoll = run(['enemySpeed', 'deathPhase2Speed'], on({ deathPhase2Speed: {}, enemySpeed: hasParam ? { includeBosses: true } : {} }));
    expect(withRoll.warnings.some((w) => /also rolls bosses/.test(w))).toBe(hasParam);
    expect(withRoll.writes).toEqual([[DP_OPT.pattern, [0x11]], [DP_OPT.percent, [25, 2]]]);
    expect(run(['deathPhase2Speed'], on({ deathPhase2Speed: {} })).warnings).toEqual([]);
  });

  it("reads the second-form HP from his create and refuses a changed Death (MOD_PRECHECK)", () => {
    expect(readDeath(synthetic(3000), 'x', 'X')).toEqual({ secondFormHp: 3000, tableHp: 4444 });
    const bad: [string, (rom: Uint8Array) => void][] = [
      ['update', (rom) => w32(rom, ENEMY_TABLE + DEATH.id * ENEMY_RECORD + 4, 0x080bf5fd + 0x10)],
      ['robe', (rom) => w32(rom, DEATH.literals.robe, 0)],
      ['scythe', (rom) => w32(rom, DEATH.literals.scythe, 0x080bc82d + 2)],
      ['sphere', (rom) => w32(rom, DEATH.literals.sphere, 0)],
      ['overlay', (rom) => w32(rom, DEATH.literals.overlay, 0)],
      ['hp', (rom) => w32(rom, DEATH.hpLiteral, 0)],
    ];
    for (const [what, f] of bad) {
      const rom = synthetic();
      f(rom);
      let err: unknown = null;
      try {
        readDeath(rom, 'deathPhase2Sickles', 'Death phase 2: sickles');
      } catch (e) {
        err = e;
      }
      expect(err, what).toBeInstanceOf(DiamondError);
      expect((err as DiamondError).code).toBe('MOD_PRECHECK');
      expect((err as Error).message).toMatch(/Death \(enemy 0x6B\)/);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)("Death's second form on the real ROM (AOS_ROM)", () => {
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
      ['CopperSoul2026 + QoL, fuse-then-qol, seed 424242 (area randomizer, dead-end boss shuffle, stat randomizer)', 'CopperSoul2026', 424242, { order: 'fuse-then-qol' }],
      ['CopperSoul2026 + QoL, qol-then-fuse, seed 777', 'CopperSoul2026', 777, { order: 'qol-then-fuse' }],
      ['Fuse DoorAllBosses (door randomizer), seed 9999', 'fuse:DoorAllBosses', 9999, {}],
    ];
    for (const [name, preset, seed, extra] of variants) {
      const s = { ...plainPreset(preset), ...extra } as CombinedSettings;
      s.fuse.seed = seed;
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, settings: s, rom: r.rom, filename: r.filename });
    }
  }, 900_000);

  it('Death on the clean ROM and in every pipeline output: his code unchanged, the second-form HP 2444 (the table HP is not used)', () => {
    expect(readDeath(clean, 'x', 'X')).toEqual({ secondFormHp: 2444, tableHp: 4444 });
    for (const b of bases) {
      expect(readDeath(b.rom, 'x', 'X').secondFormHp, b.name).toBe(2444);
      // neither Fuse nor the QoL writes his code (0x080BB000-0x080BF800)
      expect(Buffer.from(b.rom.slice(0x080bb000 - GBA, 0x080bf800 - GBA)).equals(Buffer.from(clean.slice(0x080bb000 - GBA, 0x080bf800 - GBA))), b.name).toBe(true);
    }
  });

  it('DiamondSoul with these switches on (retired) or off (parameters changed) leaves every pipeline output byte-identical', async () => {
    for (const b of bases) {
      for (const d of [
        { enabled: true, mods: { deathPhase2Double: { enabled: false, params: { copyHpPercent: 20 } }, deathPhase2Speed: { enabled: false, params: {} } } } as DiamondSettings,
        on({ deathPhase2Double: {}, deathPhase2Speed: {} }),
      ]) {
        const r = await generateCombined(clean, { ...b.settings, diamond: d }, { fuse, qol }, { identity, diamondTest: false });
        expect(Buffer.from(r.rom).equals(Buffer.from(b.rom)), b.name).toBe(true);
        expect(r.filename).toBe(b.filename);
      }
    }
  }, 900_000);
});
