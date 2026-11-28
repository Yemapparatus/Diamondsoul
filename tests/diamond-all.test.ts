// DiamondSoul integration: every mod at once.
//   * static (no ROM): the modules share nothing they should not: one frame hook index per module (= layout.json,
//     = the dispatcher's call order), one owner per vanilla site and trampoline, every RAM address a template uses lies
//     in its module's own RAM block, the core's blocks, its own spawn record or a documented gym field;
//   * real pipeline (AOS_ROM): with ALL mods on (also a test build with the gym and every test-only site) on
//     CopperSoul 2026 + QoL CopperSoul (both orders), IronSoul, Fuse Area (boss shuffle + area rando), Fuse AreaExpert
//     (Double Chaos) and CopperSoul 2026 with the palette mod: every mod is applied (header bits), the output is
//     deterministic, every changed byte lies inside a DiamondSoul allocation, no byte Fuse, the QoL or the palette mod
//     changed is touched except the declared overwrites, writes of different owners never overlap, and DiamondSoul off
//     / on with no mod / on with every mod off stays byte-identical to the plain output;
//   * tools/re/diamond/ds-alloc-check.mjs passes;
//   * headless emulator (when the runner is built): an all-mods test ROM boots and five gym fights (Legion, Chaos core,
//     Balore, Death, Graham) run with every hook called each frame, with the newer switches probed (Double Balore
//     (stacked) on its own fist seed, Death phase 2: sickles, Graham) (the full 12-target, 1800-frame matrix
//     over 8 baselines is tools/emu/scripts/diamond-all-smoke.mjs).
//   * the ruleset baseline (the combined preset "DiamondSoul", with its palette) runs every mod with Kaizo Graham
//     (fusecv's bundled file).
// Nothing derived from the ROM is written into the project.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Bytes, CombinedSettings, DiamondResult, DiamondSettings, FuseEngine, PaletteProvider, QolEngine } from '../src/engines/types';
import * as core from '../src/core';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, diamondLayer, moduleWriteRanges, type DiamondEngineLayer } from '../src/engines/diamond/index';
import { addRelinkPatchFile } from '../src/engines/diamond/relinkAdapter';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { createPaletteProvider } from '../src/engines/palette/index';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const GBA = 0x08000000;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/diamond-all-lib.mjs')).href)) as Any;

// ------------------------------------------------------------------------------------------------ static
describe('DiamondSoul modules side by side (templates and layout.json)', () => {
  const L = DS_LAYOUT;
  const mods = Object.values(DS_TEMPLATES).filter((t) => !t.stub && !t.placeholder);

  it('every module with code is built; its frame hook index is its layout index (dispatcher order), each index once', () => {
    const built = new Set(mods.map((t) => t.module));
    for (const def of core.DS_MODS) for (const m of def.modules) if (L.modules[m]!.rom.length || L.modules[m]!.sites.length) expect(built.has(m), `${def.id}: ${m}`).toBe(true);
    const seen = new Map<number, string>();
    for (const t of mods) {
      if (!t.frameHook) continue;
      expect(t.frameHook.index, t.module).toBe(L.modules[t.module]!.hook);
      expect(seen.has(t.frameHook.index), `hook ${t.frameHook.index}: ${seen.get(t.frameHook.index)} and ${t.module}`).toBe(false);
      seen.set(t.frameHook.index, t.module);
    }
    // the documented call order: gym 0, room effects 1, swarms 2, Double Headhunter 3, Julius 4, DVD 5, weapon 6,
    // desperation snake 8 (7 is the speed wrapper's hook-off bit), Double Balore 9, Double Balore (stacked) 10,
    // Curse of Scimitar 11, Death phase 2 (double / +25 % speed) 13, the arena effects' text label 14 (after room
    // effects 1; 12 is JB-X's hook-off bit, it has no frame hook either; 15 is free)
    expect([...seen.entries()].sort((a, b) => a[0] - b[0]).map(([i, m]) => `${i}:${m}`)).toEqual([
      '0:gym', '1:roomEffects', '2:swarms', '3:doubleHeadhunter', '4:juliusTwin', '5:chaosDvd', '6:weaponPerKill', '8:chaosDesperation', '9:doubleBalore', '10:doubleBaloreTogether', '11:scimitarCurse', '13:deathPhase2', '14:roomEffectsLabel',
    ]);
    expect(L.modules.enemySpeed!.hook).toBe(7);
    expect(L.modules.jbx!.hook).toBe(12);
  });

  // (two owners only for mods that are never on together: Double Headhunter and Headhunter: all forms at once, below)
  it('each vanilla site and trampoline has one owner module, and each template writes only its own sites', () => {
    const owners = new Map<string, string[]>();
    for (const [id, m] of Object.entries(L.modules)) for (const x of [...m.sites, ...m.trampolines.map((t) => `tramp:${t}`)]) owners.set(x, [...(owners.get(x) ?? []), id]);
    // a second owner only where every mod of one module switches off every mod of the other (registry excludedBy):
    // Double Headhunter and Headhunter: all forms at once share the orb / soul gate sites and trampolines
    const modsOf = (m: string) => core.DS_MODS.filter((d) => d.modules.includes(m));
    const excludes = (a: core.DsModDef, b: core.DsModDef) => (a.excludedBy ?? []).some((x) => x.by === b.id) || (b.excludedBy ?? []).some((x) => x.by === a.id);
    const neverTogether = (a: string, b: string) => modsOf(a).length > 0 && modsOf(a).every((x) => modsOf(b).length > 0 && modsOf(b).every((y) => excludes(x, y)));
    for (const [x, o] of owners) expect(o.length === 1 || (o.length === 2 && neverTogether(o[0]!, o[1]!)), `${x}: ${o.join(', ')}`).toBe(true);
    expect([...owners].filter(([, o]) => o.length > 1).map(([x]) => x).sort()).toEqual(['createBossOrb', 'spawnSoulForBoss', 'tramp:orb', 'tramp:soul']);
    for (const t of mods) {
      const allowed = moduleWriteRanges(L, t.module);
      for (const [k, e] of Object.entries(t.templates)) {
        if (e.site.startsWith('DS+')) continue;
        const a = parseInt(e.site, 16);
        expect(allowed.some((r) => a >= r.range.start && a + e.len <= r.range.endExclusive), `${t.module}/${k} ${e.site}`).toBe(true);
      }
    }
  });

  it('every RAM address a template uses is its own block, the core\'s, its spawn record or a documented gym field', () => {
    const ram = (m: string) => L.modules[m]!.ram.map((r) => [r.start, r.endExclusive] as [number, number]);
    const coreState: [number, number][] = [[0x0203f000, 0x0203f080]]; // core state + boss context (read; the gym writes epoch / hook-off)
    // uids 0x3C / 0x3D / 0x3E / 0x3F; the two Double Balore modules share uid 0x3C's record (the second round is retired);
    // Double Headhunter and Death phase 2 share uid 0x3E's record (layout.json spawnUids: different rooms, never both);
    // Headhunter: all forms at once uses 0x3D's (Julius's room only) and 0x3E's (never on with Double Headhunter)
    const spawnRecord: Record<string, number[]> = {
      doubleBalore: [0x0203f2a0], doubleBaloreTogether: [0x0203f2a0], juliusTwin: [0x0203f2ac], doubleHeadhunter: [0x0203f2b8], deathPhase2: [0x0203f2b8], swarms: [0x0203f2c4],
      headhunterForms: [0x0203f2ac, 0x0203f2b8],
    };
    const gymFields: Record<string, number[]> = { chaosDvd: [0x0203f0a0], weaponPerKill: [0x0203f0a4] }; // mailbox dvdSpeed / fakeKill (test builds)
    // the text label reads the room-effect module's block (it is written only together with that module)
    const readsBlock: Record<string, string> = { roomEffectsLabel: 'roomEffects' };
    for (const t of mods) {
      for (const [k, e] of Object.entries(t.templates)) {
        for (const m of e.hex.matchAll(/\{u32\(dsram\+0x([0-9a-fA-F]+)\)\}/g)) {
          const a = L.ram.start + parseInt(m[1]!, 16);
          const ok =
            t.module === 'core' ||
            ram(t.module).some(([s, x]) => a >= s && a < x) ||
            coreState.some(([s, x]) => a >= s && a < x) ||
            (spawnRecord[t.module] ?? []).includes(a) ||
            (gymFields[t.module] ?? []).includes(a) ||
            (readsBlock[t.module] !== undefined && ram(readsBlock[t.module]!).some(([s, x]) => a >= s && a < x));
          expect(ok, `${t.module}/${k}: RAM ${H(a)}`).toBe(true);
        }
      }
    }
    // the spawn records are the core's, one 12-byte record per DiamondSoul uid
    const rec = L.modules.core!.ram.find((r) => r.start === 0x0203f2a0)!;
    expect(rec.endExclusive - rec.start).toBe(4 * 12);
    for (const a of Object.values(spawnRecord).flat()) expect(a >= rec.start && a + 12 <= rec.endExclusive).toBe(true);
  });

  it('tools/re/diamond/ds-alloc-check.mjs: no conflict (with the clean ROM when AOS_ROM is set)', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/re/diamond/ds-alloc-check.mjs'), ...(HAVE_ROM ? ['--rom', ROM_PATH!] : [])], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('OK: no conflicts');
    expect(r.stdout).toMatch(/layout\.json: \d+ ranges checked/);
  });

  it('the all-mods settings switch on every mod (the test build adds the gym and the test-only sites)', () => {
    const all = lib.allModsSettings(core) as DiamondSettings;
    const t = lib.allModsSettings(core, { test: true }) as DiamondSettings;
    // every mod that is not retired, except Kaizo Graham (it needs fusecv's file in the store: the `kaizo` variant and
    // tests/diamond-kaizoGraham.test.ts run it with every other mod) and Headhunter: all forms at once (it switches
    // Double Headhunter off, which every mod at once keeps; tests/diamond-headhunterForms.test.ts runs it)
    const notHere = (id: string) => id !== 'kaizoGraham' && id !== 'headhunterForms' && core.dsMod(id)!.retired === undefined;
    expect(core.activeDiamondMods(all, { allowTest: false })).toEqual(core.DS_MODS.filter((m) => !m.testOnly && notHere(m.id)).map((m) => m.id));
    expect(core.activeDiamondMods(t)).toEqual(core.DS_MODS.filter((m) => notHere(m.id)).map((m) => m.id));
    // the four boss challenges, each with a swarm and an arena effect; no other boss has either
    const arena = core.arenaView(all);
    expect(arena.filter((x) => x.roomEffect !== 'off').map((x) => x.boss)).toEqual(lib.CHALLENGE_BOSSES);
    expect(arena.filter((x) => x.swarm).map((x) => x.boss)).toEqual(lib.CHALLENGE_BOSSES);
  });

  it('the Kaizo variant (the ruleset baseline): Kaizo Graham (final version, final form +25 %) on top, every other mod the same', () => {
    const ids = (d: DiamondSettings, test: boolean) => core.activeDiamondMods(d, { allowTest: test });
    for (const test of [false, true]) {
      const base = ids(lib.allModsSettings(core, { test }) as DiamondSettings, test);
      const kaizo = lib.allModsSettings(core, { test, kaizo: true }) as DiamondSettings;
      expect(ids(kaizo, test)).toEqual(core.DS_MODS.map((m) => m.id).filter((id) => id === 'kaizoGraham' || base.includes(id)));
      const n = core.normalizeDiamondSettings(kaizo);
      expect(n.mods.kaizoGraham.params).toMatchObject({ variant: 'final', finalSpeed: '25' });
      expect(n.mods.grahamSpeed.enabled).toBe(false);
    }
    // the ruleset baseline: the combined preset "DiamondSoul" (its Fuse / QoL part), every mod with Kaizo Graham
    const rs = (lib.ALL_BASELINES as { id: string; preset: string; kaizo?: boolean }[]).find((b) => b.id === 'ruleset')!;
    expect(rs).toMatchObject({ preset: 'DiamondSoul', kaizo: true, palette: true });
    expect(lib.baselineSettings(core, rs, null).palette).toBe('symphony');
    expect(lib.baselineSettings(core, lib.ALL_BASELINES[0], null).palette).toBe('vanilla');
    expect(core.COMBINED_PRESETS.some((p: { id: string }) => p.id === rs.preset)).toBe(true);
    expect(ids(lib.baselineDiamond(core, rs, { test: true }), true)).toContain('kaizoGraham');
    expect(ids(lib.baselineDiamond(core, lib.ALL_BASELINES[0], { test: true }), true)).not.toContain('kaizoGraham');
    expect(fs.existsSync(path.join(ROOT, lib.KAIZO_TAR))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ real pipeline
describe.skipIf(!HAVE_ROM)('every DiamondSoul mod at once in the real pipeline (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: core.RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  let palette: PaletteProvider;

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = core.identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });
    // the ruleset baseline links fusecv's Kaizo Graham (the page's bundled file)
    const tar = path.join(ROOT, lib.KAIZO_TAR);
    expect(addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled')).toMatchObject({ ok: true });
  });

  /** The real layer, keeping its result (writes) for the checks. */
  function capturing(): { layer: DiamondEngineLayer; last: () => DiamondResult } {
    let last: DiamondResult | null = null;
    return {
      layer: {
        apply(rom: Bytes, s: DiamondSettings, ctx) {
          last = diamondLayer.apply(rom, s, ctx);
          return last;
        },
      },
      last: () => last!,
    };
  }

  const gen = (s: CombinedSettings, diamond?: DiamondEngineLayer, test = false) =>
    core.generateCombined(clean, s, { fuse, qol, palette, ...(diamond ? { diamond } : {}) }, { identity, diamondTest: test });

  /** Every mod off but every parameter changed: must write nothing. */
  function offWithParams(): DiamondSettings {
    let d: DiamondSettings = { enabled: true };
    for (const m of core.DS_MODS) {
      for (const p of m.params) {
        if (p.locked) continue;
        if (p.kind === 'bool') d = core.setDiamondParam(d, m.id, p.id, !p.default);
        else if (p.kind === 'int') d = core.setDiamondParam(d, m.id, p.id, p.default === p.max ? p.min : p.max);
        else if (p.kind === 'choice') d = core.setDiamondParam(d, m.id, p.id, p.choices.find((c) => c.value !== p.default)!.value);
        else if (p.kind === 'multi') d = core.setDiamondParam(d, m.id, p.id, p.choices.map((c) => c.value));
        else for (const b of p.bosses) d = core.setDiamondBossParam(d, m.id, p.id, b, p.choices.find((c) => c.value !== p.default[b])!.value);
      }
      d = core.setDiamondModEnabled(d, m.id, false);
    }
    return d;
  }

  const owned = Object.values(DS_LAYOUT.owned).map((o) => [o.start - GBA, o.endExclusive - GBA] as [number, number]);
  const MARKERS: [number, number] = [0x701400, 0x701430];

  for (const b of lib.ALL_BASELINES as { id: string; preset: string; seed: number; order?: string; palette?: boolean; kaizo?: boolean }[]) {
    it(`${b.id} (${b.preset}${b.order === 'qol-then-fuse' ? ', QoL first' : b.order === 'fuse-then-qol' ? ', Fuse first' : ''}${b.palette ? ', palette' : ''}${b.kaizo ? ', Kaizo Graham' : ''}, seed ${b.seed}): all mods; DiamondSoul off stays the plain ROM`, async () => {
      const base = await gen(lib.baselineSettings(core, b, null));
      const plain = sha1(base.rom);
      // DiamondSoul off-equivalents: on with no mod, on with every mod off but every parameter changed
      for (const d of [{ enabled: true }, offWithParams()] as DiamondSettings[]) {
        const r = await gen(lib.baselineSettings(core, b, d), undefined, true);
        expect(sha1(r.rom), JSON.stringify(d).slice(0, 80)).toBe(plain);
        expect(r.filename).toBe(base.filename);
      }
      // the palette mod's bytes (to prove DiamondSoul never touches them)
      const palBytes = b.palette ? await palette.patchedClean('symphony', clean) : null;

      for (const test of [false, true]) {
        const settings = lib.baselineSettings(core, b, lib.baselineDiamond(core, b, { test })) as CombinedSettings;
        const cap = capturing();
        const r = await gen(settings, cap.layer, test);
        const ds = cap.last();
        const label = `${b.id}${test ? ' (test build)' : ''}`;
        // every mod applied: header bit per mod, test flag, file name, spoiler block
        const active = core.activeDiamondMods(settings.diamond, { allowTest: test });
        // every mod that is not retired (the gym only in the test build), Kaizo Graham only on the Kaizo baseline, never
        // Headhunter: all forms at once (it would switch Double Headhunter off)
        expect(active, label).toEqual(core.DS_MODS.filter((m) => !m.retired && (test || !m.testOnly) && (m.id !== 'kaizoGraham' || !!b.kaizo) && m.id !== 'headhunterForms').map((m) => m.id));
        const bits = active.reduce((acc, id) => acc | (1 << core.dsMod(id)!.code), 0) >>> 0;
        const rd32 = (a: number) => (r.rom[a - GBA]! | (r.rom[a - GBA + 1]! << 8) | (r.rom[a - GBA + 2]! << 16) | (r.rom[a - GBA + 3]! << 24)) >>> 0;
        expect(H(rd32(0x087b0008)), label).toBe(H(bits));
        expect(r.rom[0x7b0007]! & 1, label).toBe(test ? 1 : 0);
        expect(r.filename, label).toBe(base.filename.replace('.gba', test ? '_(ds)-DSTEST.gba' : '_(ds).gba'));
        expect(ds.testBuild).toBe(test);
        const lines = r.spoiler.split('\n');
        for (const want of ['DiamondSoul layer: applied', 'Naming-screen markers: recomputed over the final ROM (palette colors excluded)']) expect(lines.some((l) => l.startsWith(want)), `${label}: ${want}`).toBe(true);
        const graham = b.kaizo ? ['  Kaizo Graham speed: his final form (phase 3) at +25%'] : [];
        for (const prefix of ['  Chaos: Spiral DVD core', '  Room effects:', '  Swarms:', '  Death:', '  Death phase 2: sickles', '  Legion: corpses with 500 HP', '  Double Balore (stacked', ...graham, '  Weapons per boss kill', '  Armor per boss kill', '  Curse damage:', '  Curse of Scimitar:', '  JB-X (every room):']) {
          expect(lines.some((l) => l.startsWith(prefix)), `${label}: ${prefix}`).toBe(true);
        }
        expect(r.warnings.some((w) => w.includes('not implemented yet')), label).toBe(false);
        // every installed frame hook: 0 gym (test), 1 room effects, 2 swarms, 3 Double Headhunter, 4 Julius, 5 DVD, 6 weapon, 8 snake,
        // 10 Double Balore (stacked), 11 Curse of Scimitar, 13 Death phase 2, 14 the arena effects' text label (9, the retired
        // second round, is never on; JB-X's 12 is a hook-off bit only)
        expect(lib.installedHooks(r.rom), label).toBe(test ? 0x6d7f : 0x6d7e);
        // diamond-all-smoke.mjs tells Kaizo Graham ROMs apart by his stub (its Graham probe expects his phase 1 then)
        expect(lib.kaizoLinked(r.rom), label).toBe(!!b.kaizo);
        expect(lib.kaizoLinked(base.rom), label).toBe(false);
        // writes of different owners never overlap (every pair, not only neighbours); every write lies in a layout range
        // of its owner (or the markers). The allowed overlaps: a mod writing its option bytes into the slot of a module
        // it uses whose name is not a mod id (the module's template is written as owner "<module>"; e.g. Death phase 2:
        // sickles writes its rate byte and its tiles in module deathPhase2's slot; Windy / bouncy arenas writes the
        // option byte of its companion, the text label); and, since 2026-10-24, the armor per kill's option block
        // ak_opts inside the weapon module's template (the module named like the weapon mod: the armor is its second
        // consumer): an armor write only inside ak_opts and only over the template's range (the weapon mod's wk_opts
        // merges into it; diamond-armorPerKill.test.ts checks that ak_opts stays zero with the weapon alone). Never the
        // core.
        const w = [...ds.writes].sort((x, y) => x.start - y.start);
        const usesModule = (mod: string, m: string) =>
          m !== 'core' && !core.dsMod(m) && ((core.dsMod(mod)?.modules.includes(m) ?? false) || Object.keys(core.dsMod(mod)?.companionModules ?? {}).includes(m));
        const wkT = DS_TEMPLATES.weaponPerKill!;
        const wkAt = (label: string) => DS_LAYOUT.rom.start + parseInt(wkT.symbols[label]!, 16);
        const wkSlot = DS_LAYOUT.rom.start + parseInt(wkT.templates.wk_code!.site.slice(3), 16);
        type W = (typeof w)[number];
        const isWkTemplate = (x: W) => x.owner === 'weaponPerKill' && x.start === wkSlot && x.endExclusive === wkSlot + wkT.templates.wk_code!.len;
        const akInTemplate = (a: W, t: W) => a.owner === 'armorPerKill' && a.start >= wkAt('ak_opts') && a.endExclusive <= wkAt('ak_opts_end') && isWkTemplate(t);
        const sameFamily = (x: W, y: W) => x.owner === y.owner || usesModule(x.owner, y.owner) || usesModule(y.owner, x.owner) || akInTemplate(x, y) || akInTemplate(y, x);
        for (let i = 0; i < w.length; i++) {
          for (let j = i + 1; j < w.length && w[j]!.start < w[i]!.endExclusive; j++) {
            expect(sameFamily(w[i]!, w[j]!), `${label}: ${w[i]!.owner} / ${w[j]!.owner} at ${H(w[j]!.start)}`).toBe(true);
          }
        }
        // every changed byte: inside a write; a byte Fuse / the QoL / the palette changed only in a declared overwrite
        let changed = 0;
        const notInWrite: string[] = [];
        const clobbered: string[] = [];
        for (let i = 0; i < clean.length; i++) {
          if (r.rom[i] === base.rom[i]) continue;
          changed++;
          const a = i + GBA;
          if (!ds.writes.some((x) => a >= x.start && a < x.endExclusive) && notInWrite.length < 5) notInWrite.push(H(a));
          const ownedHere = owned.some(([s, e]) => i >= s && i < e) || (i >= MARKERS[0] && i < MARKERS[1]);
          if (base.rom[i] !== clean[i] && !ownedHere && clobbered.length < 5) clobbered.push(H(a));
          if (palBytes && palBytes[i] !== clean[i] && !(i >= MARKERS[0] && i < MARKERS[1]) && clobbered.length < 5) clobbered.push(`palette ${H(a)}`);
        }
        expect(notInWrite, `${label}: changed bytes outside every write`).toEqual([]);
        expect(clobbered, `${label}: bytes of another stage changed`).toEqual([]);
        expect(changed, label).toBeGreaterThan(5_000);
        // only the 4-byte mirror literal inside the QoL code pool (when the QoL gear reset is on)
        const pool = DS_LAYOUT.owned.qolCodePool!;
        const poolWrites = ds.writes.filter((x) => x.start < pool.endExclusive && x.endExclusive > pool.start);
        const qolReset = !!settings.qol?.enableBossKillGearReset;
        expect(poolWrites.map((x) => x.endExclusive - x.start), label).toEqual(qolReset ? [4] : []);
        // deterministic
        const again = await gen(settings, undefined, test);
        expect(sha1(again.rom), `${label}: deterministic`).toBe(sha1(r.rom));
        // the markers differ from the plain ROM's (they fingerprint the DiamondSoul settings)
        expect(core.readMarkerPairs(r.rom), label).not.toEqual(core.readMarkerPairs(base.rom));
      }
    });
  }

  it('the production all-mods ROM and the test build differ only in DiamondSoul bytes; the gym adds no vanilla site', async () => {
    const b = lib.ALL_BASELINES[0];
    const prod = await gen(lib.baselineSettings(core, b, lib.allModsSettings(core)), undefined, false);
    const cap = capturing();
    await gen(lib.baselineSettings(core, b, core.setDiamondModEnabled(lib.allModsSettings(core), 'gym', true)), cap.layer, true);
    const gymWrites = cap.last().writes.filter((x) => x.owner === 'gym');
    expect(gymWrites.length).toBeGreaterThan(0);
    for (const x of gymWrites) expect(x.start >= 0x087b8000 && x.endExclusive <= 0x087b9000, H(x.start)).toBe(true);
    expect(prod.filename.endsWith('_(ds).gba')).toBe(true);
    // the real engine's impls are the registry's mods, every one implemented
    expect(DS_MOD_IMPLS.every((m) => m.implemented)).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ emulator
describe.skipIf(!HAVE_EMU)('an all-mods test ROM in the headless emulator (tools/emu)', () => {
  it('boots to control; five gym fights (600 frames, Balore 1800) with every installed hook called, DS RAM intact, no watchdog event; the newer switches probed', async () => {
    const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const out = process.env.AOS_EMU_OUT;
    const mk = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-all-'));
      } catch {
        return null;
      }
    };
    const dir = (out && fs.existsSync(out) ? mk(out) : null) ?? mk(os.tmpdir())!;
    try {
      const d = lib.allModsSettings(core, { test: true });
      const r = diamondLayer.apply(clean, d, { seed: 424242, cleanRom: clean, test: true });
      const gym = (await import('../src/engines/diamond/mods/gym')) as Any;
      const romFile = path.join(dir, 'all-vanilla.gba');
      fs.writeFileSync(romFile, r.rom);
      fs.writeFileSync(path.join(dir, 'all-vanilla.json'), JSON.stringify({ targets: gym.findGymTargets(clean) }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/diamond-all-smoke.mjs')).href)) as Any;
      // Balore's hands make their first wind-up choice only after his intro and some 400 frames: his fight runs 1800
      const reps = [
        await smoke.runAllSmoke({ rom: romFile, out: dir, targets: 'legion,chaosCore,death,graham', fightFrames: 600 }),
        await smoke.runAllSmoke({ rom: romFile, out: dir, targets: 'balore', fightFrames: 1800 }),
      ];
      for (const rep of reps) {
        expect(rep.error).toBeUndefined();
        expect(rep.emulator.result).toBe('ok');
        expect(rep.hooks).toBe(lib.installedHooks(r.rom));
        for (const t of rep.targets) {
          expect(t.error, t.id).toBeUndefined();
          expect(t.pass, t.id).toBe(true);
          expect(t.ds.ok, `${t.id}: ${JSON.stringify(t.ds.problems)}`).toBe(true);
        }
      }
      // the newer switches (each probe's own `ok` is part of ds.ok above): Double Balore (stacked) with the copy's
      // fists on their own seed, Death phase 2: sickles, Graham (no Kaizo Graham in this ROM: no Graham mod)
      const probes = (id: string) => reps.flatMap((x) => x.targets).find((t: Any) => t.id === id)!.ds.probes;
      expect(probes('balore').stackedBalore).toMatchObject({ ok: true, bodies: 2, ownSeedOption: true });
      expect(probes('balore').stackedBalore.draws.copy).toBeGreaterThan(0);
      expect(probes('death').deathSickles).toMatchObject({ ok: true, rate: 64, status: 1 });
      expect(probes('death').deathPhase2).toBeUndefined();
      expect(probes('graham').graham).toMatchObject({ ok: true, kaizo: false, curvingOrbFrames: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
