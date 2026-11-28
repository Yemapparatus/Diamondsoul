// DiamondSoul "Kaizo Graham (fusecv)" (mod kaizoGraham; docs/DIAMONDSOUL.md "Kaizo Graham"): fusecv's relink patch
// linked at fixed addresses by the relink adapter, and its final-form speed (+25 %, 2026-10-20). Registry, settings (no
// +Speed with Kaizo Graham: Graham always faster is retired since 2026-10-22, never on; the final form's own speed
// instead), link round trips, the Graham test preset, the patch
// file (bundled from vendor/diamond/kaizoGraham, or loaded and checked against the published SHA-256), the clean
// refusal without the file, DiamondSoul-off identity; with AOS_ROM the engine on the real ROM and the real pipeline;
// with the emulator runner a Kaizo Graham fight and the final-form speed against the same build without it
// (tools/emu/scripts/kaizoGraham-smoke.mjs graham / final).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bytes, DiamondSettings, FuseEngine, FuseGenerateRequest, QolEngine } from '../src/engines/types';
import {
  DIAMOND_PRESETS,
  FUSE_VERSION,
  activeDiamondMods,
  applyDiamondPreset,
  decodeDiamondLink,
  diamondModExcluder,
  diamondRelinkPatchIds,
  dsMod,
  dsModStatus,
  encodeDiamondLink,
  fuseChecksum,
  generateCombined,
  identifyRom,
  matchDiamondPreset,
  normalizeDiamondSettings,
  setDiamondModEnabled,
  setDiamondParam,
} from '../src/core';
import { DS_LAYOUT, DS_TEMPLATES, applyDiamond, hexBytes } from '../src/engines/diamond/index';
import { creditIsLicenceRelevant } from '../src/engines/diamond/engine';
import {
  KNOWN_RELINK_PATCHES,
  addRelinkPatchFile,
  bundledRelinkPatchNames,
  bundledRelinkPatchUrls,
  checkRelinkPatchFile,
  clearRelinkPatchStore,
  loadBundledRelinkPatches,
  relinkPatchFile,
  stubTarget,
} from '../src/engines/diamond/relinkAdapter';
import { KAIZO_PHASE1_SHARES, kaizoMissingFileText } from '../src/engines/diamond/mods/kaizoGraham';
import { GRAHAM_ID, KAIZO_FINAL_FORM_CLASS, KAIZO_GRAHAM_GATE, SPC, SPEED_GATES, gateBytes, grahamClass } from '../src/engines/diamond/mods/enemySpeed';
import { findGymTargets } from '../src/engines/diamond/mods/gym';
import { readVendorPermissions, vendorAliases } from '../vite.config';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { buildTar } from '../src/engines/fuse/relink/elf-builder';
import { sha256Hex } from '../src/engines/fuse/sha256';
import { encodeQolBytes } from '../src/core/qol/codec';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GBA = 0x08000000;
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const TAR = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
const tarBytes = () => new Uint8Array(fs.readFileSync(TAR));
const kaizo = (variant = 'final', s: DiamondSettings = { enabled: true }): DiamondSettings => setDiamondParam(setDiamondModEnabled(s, 'kaizoGraham', true), 'kaizoGraham', 'variant', variant);
/** The bundled file, read the way the page does (the glob's URLs), from disk. */
const loadBundled = () => loadBundledRelinkPatches(async (url) => new Uint8Array(fs.readFileSync(path.join(ROOT, decodeURIComponent(url).replace(/^\/(@fs\/)?/, '').replace(/^.*?vendor\//, 'vendor/')))));

/** The error the function throws (the test fails when it does not throw). */
function thrown(f: () => unknown): Error & { code?: string } {
  try {
    f();
  } catch (e) {
    return e as Error & { code?: string };
  }
  throw new Error('did not throw');
}

beforeEach(() => clearRelinkPatchStore());
afterEach(() => clearRelinkPatchStore());

// ------------------------------------------------------------------------------------------------ registry + settings
describe('Kaizo Graham: registry, settings, links, presets', () => {
  it('is its own mod: credited to fusecv (licence-relevant, their code ships as is), human-tested, patch version and final-form speed', () => {
    const def = dsMod('kaizoGraham')!;
    expect(def).toMatchObject({ title: 'Kaizo Graham (fusecv)', group: 'bosses', listItem: null, modules: ['kaizoGraham', 'enemySpeed'], optionalModules: { enemySpeed: 'finalSpeed' }, gymTargets: ['graham'] });
    expect(def.credits[0]).toEqual({ who: 'fusecv', what: 'the Kaizo Graham patch and fights (the published relink objects, linked unchanged)', module: 'kaizoGraham', thirdParty: true });
    expect(def.credits[1]).toMatchObject({ who: 'Xanthus' }); // the idea of running an update twice (the final-form speed)
    expect(creditIsLicenceRelevant(DS_LAYOUT, def.credits[0]!)).toBe(true);
    expect(dsModStatus('kaizoGraham')).toMatchObject({ implemented: true, status: 'human-tested' });
    expect(def.params.map((p) => p.id)).toEqual(['variant', 'finalSpeed']);
    const v = def.params[0]!;
    expect(v.kind === 'choice' && v.choices.map((c) => [c.value, !!c.testOnly])).toEqual([['final', false], ['phase2', false], ['finalPhase2', true]]);
    const sp = def.params[1]!;
    expect(sp.kind === 'choice' && sp.choices.map((c) => [c.value, !!c.testOnly])).toEqual([['25', false], ['off', true]]);
    expect(normalizeDiamondSettings({ enabled: true }).mods.kaizoGraham).toEqual({ enabled: false, params: { variant: 'final', finalSpeed: '25' } });
    // a production build always has the +25 % (the comparison without it is a test variant)
    expect(normalizeDiamondSettings(setDiamondParam(kaizo(), 'kaizoGraham', 'finalSpeed', 'off'), { allowTest: false }).mods.kaizoGraham.params.finalSpeed).toBe('25');
    expect(def.relinkPatch).toEqual({ param: 'variant', files: { final: 'graham_kaizo20250930', phase2: 'graham2_kaizo20250927', finalPhase2: 'graham_kaizo20250930' } });
    // Graham always faster, which Kaizo Graham once switched off, is retired (2026-10-22): no exclusion left
    expect(dsMod('grahamSpeed')!.excludedBy).toBeUndefined();
    expect(dsMod('grahamSpeed')!.retired).toMatch(/Kaizo Graham/);
  });

  it('no +Speed with Kaizo Graham: Graham always faster is retired (never on), in normalization, the active list and the link', () => {
    const both = setDiamondModEnabled(kaizo(), 'grahamSpeed', true);
    expect(normalizeDiamondSettings(both).mods.grahamSpeed.enabled).toBe(false);
    expect(activeDiamondMods(both)).toEqual(['kaizoGraham']);
    expect(diamondModExcluder(both, 'grahamSpeed')).toBeNull();
    // switching Graham +Speed on while Kaizo Graham is on changes nothing; the other order turns it off
    expect(activeDiamondMods(setDiamondModEnabled(kaizo(), 'grahamSpeed', true))).toEqual(['kaizoGraham']);
    expect(activeDiamondMods(kaizo('final', setDiamondModEnabled({ enabled: true }, 'grahamSpeed', true)))).toEqual(['kaizoGraham']);
    // a raw link with both flags set decodes to Kaizo Graham alone
    const raw: DiamondSettings = { enabled: true, mods: { kaizoGraham: { enabled: true }, grahamSpeed: { enabled: true, params: { percent: '100' } } } };
    expect(activeDiamondMods(raw)).toEqual(['kaizoGraham']);
    const link = encodeDiamondLink(raw);
    const back = decodeDiamondLink({ ds: '1', dso: link.dso, dsdbg: link.dsdbg });
    expect(activeDiamondMods(back.settings)).toEqual(['kaizoGraham']);
    // round trip of every version (the test one only in dev builds)
    for (const variant of ['final', 'phase2', 'finalPhase2']) {
      const s = kaizo(variant);
      const l = encodeDiamondLink(s);
      const d = decodeDiamondLink({ ds: '1', dso: l.dso, dsdbg: l.dsdbg }, { allowTest: true });
      expect(normalizeDiamondSettings(d.settings).mods.kaizoGraham).toEqual({ enabled: true, params: { variant, finalSpeed: '25' } });
      const prod = decodeDiamondLink({ ds: '1', dso: l.dso, dsdbg: l.dsdbg }, { allowTest: false });
      expect(normalizeDiamondSettings(prod.settings, { allowTest: false }).mods.kaizoGraham.params.variant).toBe(variant === 'finalPhase2' ? 'final' : variant);
    }
    // an old (or hand-made) link with both switches on: Kaizo Graham alone in dev and production builds, with the
    // retirement warning (before 2026-10-22 it named the exclusion)
    const handMade = encodeQolBytes(Uint8Array.from([1, 0, dsMod('grahamSpeed')!.code, 2, 1, 3, dsMod('kaizoGraham')!.code, 2, 1, 0]));
    for (const allowTest of [false, true]) {
      const d = decodeDiamondLink({ ds: '1', dso: handMade, dsdbg: null }, { allowTest });
      expect(activeDiamondMods(d.settings)).toEqual(['kaizoGraham']);
      expect(normalizeDiamondSettings(d.settings).mods.grahamSpeed).toEqual({ enabled: false, params: { percent: '50' } });
      expect(d.warnings).toEqual([`This link was made before a DiamondSoul change: ${dsMod('grahamSpeed')!.retired}`]);
    }
    expect(diamondRelinkPatchIds(kaizo('phase2'))).toEqual(['graham2_kaizo20250927']);
    expect(diamondRelinkPatchIds(kaizo('finalPhase2'))).toEqual(['graham_kaizo20250930']);
    expect(diamondRelinkPatchIds(kaizo('finalPhase2'), { allowTest: false })).toEqual(['graham_kaizo20250930']);
    expect(diamondRelinkPatchIds({ enabled: true })).toEqual([]);
  });

  it('the DEBUG test preset "Test: Kaizo Graham" with the gym at Graham (late loadout); "Test: Graham +Speed" is gone with its mod', () => {
    const k = DIAMOND_PRESETS.find((p) => p.id === 'test-kaizo-graham')!;
    expect(k).toMatchObject({ devOnly: true, setsGym: true });
    expect(DIAMOND_PRESETS.find((p) => p.id === 'test-graham-speed')).toBeUndefined();
    expect(k.label).toBe('Test: Kaizo Graham');
    expect(activeDiamondMods(k.settings())).toEqual(['kaizoGraham', 'gym']);
    expect(normalizeDiamondSettings(k.settings()).mods.gym.params).toMatchObject({ autoTarget: 'graham', loadout: 'late', god: false });
    expect(normalizeDiamondSettings(k.settings()).mods.kaizoGraham.params.variant).toBe('final');
    // applying it sets the gym (every other preset keeps the current gym), and the select shows it again
    const fromOther = applyDiamondPreset('test-kaizo-graham', setDiamondModEnabled({ enabled: true }, 'chaosDvd', true));
    expect(activeDiamondMods(fromOther)).toEqual(['kaizoGraham', 'gym']);
    expect(matchDiamondPreset(fromOther)!.id).toBe('test-kaizo-graham');
    expect(normalizeDiamondSettings(applyDiamondPreset('test', applyDiamondPreset('test-kaizo-graham'))).mods.gym.enabled).toBe(true);
    // the normal test preset includes neither Kaizo Graham nor (retired) Graham +Speed
    expect(activeDiamondMods(DIAMOND_PRESETS.find((p) => p.id === 'test')!.settings())).not.toContain('kaizoGraham');
    expect(activeDiamondMods(DIAMOND_PRESETS.find((p) => p.id === 'test')!.settings())).not.toContain('grahamSpeed');
  });
});

// ------------------------------------------------------------------------------------------------ the patch file
describe('Kaizo Graham: the patch file', () => {
  it("the bundled file is fusecv's published graham_kaizo20250930.tar (its SHA-256), with their five objects", () => {
    const b = tarBytes();
    expect(sha256Hex(b)).toBe('f60723321a3673becd621dfa6abe5d5ffd2d06cae5cf81d555d2948f7dbb6a6e');
    expect(KNOWN_RELINK_PATCHES.map((p) => [p.fileName, p.sha256])).toEqual([
      ['graham_kaizo20250930.tar', 'f60723321a3673becd621dfa6abe5d5ffd2d06cae5cf81d555d2948f7dbb6a6e'],
      ['graham2_kaizo20250927.tar', '7add06f4b8bcf85f913fe04311847eb803e88c089cd883fa5bfdd67af78398bb'],
    ]);
    const c = checkRelinkPatchFile('graham_kaizo20250930.tar', b);
    expect(c.ok && c.objects).toEqual(['enemy_graham1_orb_hook_rl.o', 'enemy_graham1_rl.o', 'enemy_graham2_kaizo_spawn_rl.o', 'enemy_graham2_orb_hook_rl.o', 'enemy_graham2_rl.o']);
    expect(KAIZO_PHASE1_SHARES).toEqual(['graham_1_fsm_hook', 'graham1_orb_speedup']);
  });

  it('is found through @vendor/diamond/kaizoGraham (dropping a .tar there is all a private build needs) and loads into the store', async () => {
    expect(bundledRelinkPatchNames()).toContain('graham_kaizo20250930.tar');
    expect(Object.keys(bundledRelinkPatchUrls())).toContain('graham_kaizo20250930.tar');
    expect(relinkPatchFile('graham_kaizo20250930')).toBeUndefined();
    const r = await loadBundled();
    expect(r).toEqual({ loaded: ['graham_kaizo20250930.tar'], failed: [] });
    expect(relinkPatchFile('graham_kaizo20250930')).toMatchObject({ source: 'bundled', name: 'graham_kaizo20250930.tar' });
  });

  it('with fusecv\'s permission recorded the public build ships the 0930 file; without it the folder is vendor-stub (no patch file)', () => {
    const perms = readVendorPermissions();
    const c = perms.components.find((x) => x.id === 'diamond-fusecv-kaizo-graham')!;
    expect(c).toMatchObject({ buildAlias: '@vendor/diamond/kaizoGraham', permissionGranted: true });
    const pub = vendorAliases(perms, true, ROOT);
    const a = pub.find((x) => '@vendor/diamond/kaizoGraham/x.tar'.startsWith(x.find + '/'))!;
    expect(a.find).toBe('@vendor/diamond/kaizoGraham');
    expect(a.replacement.endsWith('vendor/diamond/kaizoGraham') && !a.replacement.includes('vendor-stub')).toBe(true);
    expect(fs.existsSync(path.join(a.replacement, 'graham_kaizo20250930.tar'))).toBe(true);
    // a deliberate partial build without the permission: the stub folder holds no patch file
    const without = { components: perms.components.map((x) => (x.id === c.id ? { ...x, permissionGranted: false } : x)) };
    const s = vendorAliases(without, true, ROOT).find((x) => '@vendor/diamond/kaizoGraham/x.tar'.startsWith(x.find + '/'))!;
    expect(s.replacement.endsWith('vendor-stub/diamond/kaizoGraham')).toBe(true);
    expect(fs.readdirSync(path.join(ROOT, 'vendor-stub/diamond/kaizoGraham')).filter((f) => f.endsWith('.tar'))).toEqual([]);
    // the Xanthus alias is unaffected
    expect(pub.find((x) => '@vendor/diamond/roomEffects.json'.startsWith(x.find + '/'))!.find).toBe('@vendor/diamond');
    // private paths: the folder is its own component
    const entry = (perms as unknown as { privatePaths: { entries: { paths: string[]; components?: string[] }[] } }).privatePaths.entries.find((e) => e.paths.includes('vendor/diamond/kaizoGraham/**'))!;
    expect(entry.components).toEqual(['diamond-fusecv-kaizo-graham']);
  });

  it('a file loaded in the card is checked: a tar of objects with the published SHA-256 of the version asked for', () => {
    expect(checkRelinkPatchFile('x.tar', new Uint8Array(1000))).toMatchObject({ ok: false, error: expect.stringContaining('is not a relink patch') });
    const other = buildTar([{ name: 'a.o', data: new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk/obj/game_uptime.o'))) }]);
    if (fs.existsSync(path.join(ROOT, 'research/sdk/obj/game_uptime.o'))) {
      const c = checkRelinkPatchFile('graham_kaizo20250930.tar', other, 'graham_kaizo20250930');
      expect(c).toMatchObject({ ok: false, error: expect.stringContaining("is not fusecv's graham_kaizo20250930.tar") });
    }
    expect(checkRelinkPatchFile('mine.tar', tarBytes(), 'graham2_kaizo20250927')).toMatchObject({ ok: false, error: 'mine.tar is graham_kaizo20250930.tar, not graham2_kaizo20250927.tar.' });
    expect(addRelinkPatchFile({ name: 'my copy.tar', bytes: tarBytes() }, 'user')).toMatchObject({ ok: true });
    expect(relinkPatchFile('graham_kaizo20250930')).toMatchObject({ source: 'user', name: 'my copy.tar' });
  });
});

// ------------------------------------------------------------------------------------------------ refusals + identity
function fakeFuse(): FuseEngine {
  return {
    version: FUSE_VERSION,
    bundleSha256: 'f'.repeat(64),
    checksum: (rom) => fuseChecksum(rom),
    async generate(req: FuseGenerateRequest) {
      return { rom: req.rom.slice(), filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['Seed line'], warnings: [] };
    },
  };
}
const fakeQol: QolEngine = { patch: (rom: Bytes) => rom.slice() };

describe('Kaizo Graham without its patch file, and DiamondSoul-off identity', () => {
  it('missing file: a clear refusal that names the file and where to put it (engine and pipeline), never a crash', async () => {
    const rom = new Uint8Array(0x800000);
    // the final-form speed writes the speed module (and the core) before Kaizo Graham's own part: a synthetic ROM with
    // their vanilla sites, passed as its own clean ROM (its trampoline slot is compared with it)
    rom.set(hexBytes(DS_TEMPLATES.core!.expect.framehook!.hex), 0x043104);
    rom.set(hexBytes(DS_TEMPLATES.core!.expect.inputstamp!.hex), 0x0009a0);
    rom.set(hexBytes(DS_TEMPLATES.enemySpeed!.expect.speedcall!.hex), 0x000b96);
    expect(kaizoMissingFileText('final')).toBe("Kaizo Graham needs fusecv's graham_kaizo20250930.tar, which this build does not include: load your copy in the DiamondSoul card.");
    expect(thrown(() => applyDiamond(rom, kaizo(), { seed: 1, cleanRom: rom }))).toMatchObject({ name: 'DiamondError', code: 'MOD_PRECHECK', message: kaizoMissingFileText('final') });
    expect(() => applyDiamond(rom, kaizo('phase2'), { seed: 1, cleanRom: rom })).toThrow(/graham2_kaizo20250927\.tar/);
    const s = plainPreset('fuse:Normal');
    s.qol = null;
    // (the synthetic ROM is not the clean ROM, so the pipeline passes none: the speed module's trampoline slot check
    // would refuse first; the comparison variant without the final-form speed writes no speed module)
    s.diamond = setDiamondParam(kaizo(), 'kaizoGraham', 'finalSpeed', 'off');
    await expect(generateCombined(rom, s, { fuse: fakeFuse(), qol: fakeQol })).rejects.toMatchObject({ code: 'DIAMOND_PRECHECK', message: kaizoMissingFileText('final') });
    // the phase-2-only version needs its own file even when the final one is there
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    expect(() => applyDiamond(rom, kaizo('phase2'), { seed: 1, cleanRom: rom })).toThrow(/needs fusecv's graham2_kaizo20250927\.tar/);
  });

  it('off (or DiamondSoul off) changes nothing: the input comes back, with or without the file', () => {
    const rom = new Uint8Array(0x800000);
    rom[5] = 7;
    for (const withFile of [false, true]) {
      if (withFile) addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
      const offParam = setDiamondParam({ enabled: true }, 'kaizoGraham', 'variant', 'phase2');
      expect(applyDiamond(rom, offParam, { seed: 1 }).rom).toBe(rom);
      expect(applyDiamond(rom, { ...kaizo(), enabled: false }, { seed: 1 }).rom).toBe(rom);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the real ROM
describe.skipIf(!HAVE_ROM)('Kaizo Graham on the real ROM (AOS_ROM)', () => {
  const rom = HAVE_ROM ? new Uint8Array(fs.readFileSync(ROM_PATH!)) : new Uint8Array(0);
  const range = (id: string) => DS_LAYOUT.sites[id]!;
  const slot = DS_LAYOUT.modules.kaizoGraham!.rom[0]!;
  const inKaizo = (a: number) => (a >= slot.start && a < slot.endExclusive) || DS_LAYOUT.modules.kaizoGraham!.sites.some((s) => a >= range(s).start && a < range(s).endExclusive);
  const inEngine = (a: number) => ['header', 'credits'].some((m) => DS_LAYOUT.modules[m]!.rom.some((r) => a >= r.start && a < r.endExclusive));
  /** The speed module of the final-form speed: its slot (not its name strings), its call site and trampoline, the core. */
  const inSpeed = (a: number) =>
    [DS_LAYOUT.modules.enemySpeed!.rom[0]!, DS_LAYOUT.sites.speedCall!, DS_LAYOUT.trampolines.speed!, ...DS_LAYOUT.modules.core!.rom, DS_LAYOUT.sites.frameHook!, DS_LAYOUT.sites.inputStamp!].some((r) => a >= r.start && a < r.endExclusive);
  const cfgAt = DS_LAYOUT.rom.start + parseInt(DS_TEMPLATES.enemySpeed!.symbols.spd_config!, 16);
  const noSpeed = (s: DiamondSettings = kaizo()) => setDiamondParam(s, 'kaizoGraham', 'finalSpeed', 'off');

  it("writes only its slot, its five 8-byte stubs (over the vanilla instructions the templates expect) and the engine's header; the final-form speed adds the speed module", () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    for (const id of DS_LAYOUT.modules.kaizoGraham!.sites) {
      const e = Object.values(DS_TEMPLATES.kaizoGraham!.expect).find((x) => parseInt(x.site, 16) === range(id).start)!;
      expect([...rom.subarray(range(id).start - GBA, range(id).endExclusive - GBA)], id).toEqual([...hexBytes(e.hex)]);
    }
    // the comparison build without the final-form speed: Kaizo Graham's own ranges only
    const plain = applyDiamond(rom, noSpeed(), { seed: 424242, cleanRom: rom });
    for (let a = GBA; a < GBA + rom.length; a++) if (plain.rom[a - GBA] !== rom[a - GBA]) expect(inKaizo(a) || inEngine(a), `0x${a.toString(16)}`).toBe(true);
    expect(plain.writes.some((w) => w.owner === 'enemySpeed')).toBe(false);
    // the default: the same Kaizo bytes, plus the speed module (Graham's class 5 of 20, the final-form gate)
    const r = applyDiamond(rom, kaizo(), { seed: 424242, cleanRom: rom });
    for (let a = GBA; a < GBA + rom.length; a++) {
      if (r.rom[a - GBA] === rom[a - GBA]) continue;
      expect(inKaizo(a) || inEngine(a) || inSpeed(a), `0x${a.toString(16)}`).toBe(true);
      if (inKaizo(a)) expect(r.rom[a - GBA]).toBe(plain.rom[a - GBA]);
    }
    expect(r.rom[cfgAt + SPC.class + GRAHAM_ID - GBA]).toBe(KAIZO_FINAL_FORM_CLASS);
    expect(r.writes.filter((w) => w.owner === 'kaizoGraham').every((w) => inKaizo(w.start) && inKaizo(w.endExclusive - 1))).toBe(true);
    // each stub jumps into the slot
    for (const id of DS_LAYOUT.modules.kaizoGraham!.sites) {
      const t = stubTarget(r.rom.subarray(range(id).start - GBA, range(id).endExclusive - GBA), range(id).start);
      expect(t !== null && t >= slot.start && t < slot.endExclusive, id).toBe(true);
    }
    expect(r.credits[0]).toBe('fusecv: the Kaizo Graham patch and fights (the published relink objects, linked unchanged)');
    expect(r.spoiler.some((l) => l.includes('Kaizo Graham (fusecv): graham_kaizo20250930.tar (bundled, sha256 f60723321a3673be'))).toBe(true);
    expect(r.spoiler.some((l) => l.includes('0x080D5454 spinning fireballs (phase 2) -> graham2_orb_speedup (hook'))).toBe(true);
    // deterministic, and the same from a file the player loaded
    expect(Buffer.from(applyDiamond(rom, kaizo(), { seed: 424242, cleanRom: rom }).rom).equals(Buffer.from(r.rom))).toBe(true);
    clearRelinkPatchStore();
    addRelinkPatchFile({ name: 'copy.tar', bytes: tarBytes() }, 'user');
    expect(Buffer.from(applyDiamond(rom, kaizo(), { seed: 424242, cleanRom: rom }).rom).equals(Buffer.from(r.rom))).toBe(true);
    // the test version links the three phase-2 objects only
    const p2 = applyDiamond(rom, kaizo('finalPhase2'), { seed: 424242, cleanRom: rom });
    expect(p2.rom.subarray(range('kaizoG1Fsm').start - GBA, range('kaizoG1Fsm').endExclusive - GBA)).toEqual(rom.subarray(range('kaizoG1Fsm').start - GBA, range('kaizoG1Fsm').endExclusive - GBA));
    expect(p2.rom.subarray(range('kaizoG2Spawn').start - GBA, range('kaizoG2Spawn').endExclusive - GBA)).not.toEqual(rom.subarray(range('kaizoG2Spawn').start - GBA, range('kaizoG2Spawn').endExclusive - GBA));
  });

  it('refuses a ROM where another patch changed one of the five entries (SITE_CHANGED), naming the mod', () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const changed = rom.slice();
    changed[0x080d5456 - GBA] ^= 0xff;
    expect(thrown(() => applyDiamond(changed, kaizo(), { seed: 1 }))).toMatchObject({ code: 'SITE_CHANGED', message: expect.stringContaining('Kaizo Graham (fusecv)') });
  });

  it("final form +25 %: Graham's class 5 of 20 behind the final-form gate (core 3.1, part guard), his core keeps its speed; never Graham +Speed's", () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const cls = (r: { rom: Bytes }) => r.rom[cfgAt + SPC.class + GRAHAM_ID - GBA];
    const gi = SPEED_GATES.findIndex((g) => g.owner === GRAHAM_ID);
    const gate = (r: { rom: Bytes }) => [...r.rom.subarray(cfgAt + SPC.gate + SPC.gateSize * gi - GBA, cfgAt + SPC.gate + SPC.gateSize * gi + 4 - GBA)];
    const fixed = (r: { rom: Bytes }) => !!(r.rom[cfgAt + SPC.fixed + (GRAHAM_ID >> 3) - GBA]! & (1 << (GRAHAM_ID & 7)));
    const k = applyDiamond(rom, kaizo(), { seed: 7, cleanRom: rom });
    expect(cls(k)).toBe(5);
    expect(gate(k)).toEqual(gateBytes(KAIZO_GRAHAM_GATE));
    expect(fixed(k)).toBe(true);
    expect(k.rom[cfgAt + SPC.enabled - GBA]).toBe(1);
    expect(k.spoiler.some((l) => l.startsWith('  Kaizo Graham speed: his final form (phase 3) at +25% '))).toBe(true);
    // with the speed roll: every other type keeps its roll, Graham's stays the final-form one
    const speed = setDiamondParam(setDiamondModEnabled({ enabled: true }, 'enemySpeed', true), 'enemySpeed', 'profile', 'allplus');
    const alone = applyDiamond(rom, speed, { seed: 7, cleanRom: rom });
    expect(cls(alone)).toBe(0); // bosses are never rolled
    const withKaizo = applyDiamond(rom, kaizo('final', speed), { seed: 7, cleanRom: rom });
    expect(cls(withKaizo)).toBe(5);
    for (let id = 0; id < 113; id++) if (id !== GRAHAM_ID) expect(withKaizo.rom[cfgAt + SPC.class + id - GBA]).toBe(alone.rom[cfgAt + SPC.class + id - GBA]);
    // Graham +Speed (retired) on as well: it stays off, his class stays the final-form one, the gate stays the whitelist
    const all = applyDiamond(rom, setDiamondModEnabled(kaizo('final', speed), 'grahamSpeed', true), { seed: 7, cleanRom: rom });
    expect([cls(all), fixed(all)]).toEqual([5, true]);
    expect(gate(all)).toEqual(gateBytes(KAIZO_GRAHAM_GATE));
    expect(grahamClass(50)).toBe(10);
    // the comparison without the speed: Graham class 0 (the roll's module still there for the others)
    const off = applyDiamond(rom, noSpeed(kaizo('final', speed)), { seed: 7, cleanRom: rom });
    expect([cls(off), fixed(off)]).toEqual([0, false]);
    expect(gate(off)).toEqual([GRAHAM_ID, 3, 0x01, 0xe0]);
    expect(off.spoiler.some((l) => l.startsWith('  Kaizo Graham speed: off (test comparison'))).toBe(true);
  });

  it('together with every other mod (the all-mods test build): no conflict, every other mod still applied, Graham +25 % in his final form only', async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const core = await import('../src/core');
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/diamond-all-lib.mjs')).href)) as Any;
    const all = kaizo('final', lib.allModsSettings(core, { test: true }) as DiamondSettings);
    // every mod of the all-mods build (Graham always faster is retired since 2026-10-22), plus Kaizo Graham
    const base = activeDiamondMods(lib.allModsSettings(core, { test: true }) as DiamondSettings);
    expect(base).not.toContain('grahamSpeed');
    expect(activeDiamondMods(all)).toEqual(core.DS_MODS.map((m) => m.id).filter((id) => id === 'kaizoGraham' || (base.includes(id) && id !== 'grahamSpeed')));
    const without = applyDiamond(rom, lib.allModsSettings(core, { test: true }), { seed: 424242, cleanRom: rom, test: true });
    const r = applyDiamond(rom, all, { seed: 424242, cleanRom: rom, test: true });
    expect(r.writes.some((w) => w.owner === 'kaizoGraham')).toBe(true);
    // every byte another mod writes is the same as without Kaizo Graham, except Graham's speed class, his gate entry,
    // his core's fixed bit (the final-form speed) and the header
    const cfg = cfgAt;
    expect(r.rom[cfg + SPC.class + GRAHAM_ID - GBA]).toBe(5);
    const gi = SPEED_GATES.findIndex((g) => g.owner === GRAHAM_ID);
    const gateRange = [cfg + SPC.gate + SPC.gateSize * gi, cfg + SPC.gate + SPC.gateSize * (gi + 1)];
    const fixedByte = cfg + SPC.fixed + (GRAHAM_ID >> 3);
    const header = DS_LAYOUT.modules.header!.rom[0]!;
    const credits = DS_LAYOUT.modules.credits!.rom[0]!;
    const speedNames = DS_LAYOUT.modules.enemySpeed!.rom[1]!; // Graham's speed tag is gone, so the tagged names shift
    const namePtrs = DS_LAYOUT.owned.enNamePtrs!;
    const allowed = (a: number) =>
      inKaizo(a) || (a >= header.start && a < header.endExclusive) || (a >= credits.start && a < credits.endExclusive) || (a >= speedNames.start && a < speedNames.endExclusive) || (a >= namePtrs.start && a < namePtrs.endExclusive) || a === cfg + SPC.class + GRAHAM_ID || (a >= gateRange[0]! && a < gateRange[1]!) || a === fixedByte;
    for (let a = GBA; a < GBA + rom.length; a++) if (r.rom[a - GBA] !== without.rom[a - GBA]) expect(allowed(a), `0x${a.toString(16)}`).toBe(true);
    // licence-relevant credits first: Xanthus's room effects (registry order), then fusecv's linked code
    expect(r.credits.slice(0, 2).some((c) => /^fusecv: the Kaizo Graham patch/.test(c))).toBe(true);
  });

  it('the real pipeline (CopperSoul2026 + QoL, both orders): only DiamondSoul ranges and the markers differ from the ROM without it', async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    const qol = createQolEngine();
    const identity = identifyRom(rom);
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const s = plainPreset('CopperSoul2026');
      s.fuse.seed = 424242;
      s.order = order;
      const plain = await generateCombined(rom, s, { fuse, qol }, { identity });
      s.diamond = kaizo();
      const ds = await generateCombined(rom, s, { fuse, qol }, { identity });
      expect(ds.spoiler).toContain("Kaizo Graham (fusecv): graham_kaizo20250930.tar");
      expect(ds.filename).toMatch(/_\(ds\)\.gba$/);
      const markers = (a: number) => a >= 0x08701400 && a < 0x08701430;
      for (let a = GBA; a < GBA + rom.length; a++) {
        if (ds.rom[a - GBA] !== plain.rom[a - GBA]) expect(inKaizo(a) || inEngine(a) || inSpeed(a) || markers(a), `${order} 0x${a.toString(16)}`).toBe(true);
      }
      // DiamondSoul on with Kaizo Graham off (a changed parameter) is the plain ROM
      s.diamond = setDiamondParam({ enabled: true }, 'kaizoGraham', 'variant', 'phase2');
      const off = await generateCombined(rom, s, { fuse, qol }, { identity });
      expect(Buffer.from(off.rom).equals(Buffer.from(plain.rom))).toBe(true);
    }
  }, 600_000);
});

// ------------------------------------------------------------------------------------------------ emulator
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!HAVE_EMU)('Kaizo Graham in the headless emulator (tools/emu)', () => {
  it("Graham's fight with the final version: phase 1 delays of 8 and curving fireballs; phase 2 spreads of 3-6 with a faster 3-4 crossing them", async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const settings = setDiamondParam(setDiamondModEnabled(kaizo(), 'gym', true), 'gym', 'loadout', 'late');
    const r = applyDiamond(rom, settings, { seed: 424242, cleanRom: rom, test: true });
    // outside the project: $AOS_EMU_OUT (the scratchpad) or, when that fails (a long path), the OS temp directory, like
    // the other emulator suites; removed afterwards
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'ds-kaizo-emu-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ds-kaizo-emu-'));
    try {
      fs.writeFileSync(path.join(dir, 'kg-final.gba'), r.rom);
      fs.writeFileSync(path.join(dir, 'kg-final.json'), JSON.stringify({ targets: findGymTargets(rom) }));
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/kaizoGraham-smoke.mjs')).href)) as Any;
      const rep = await smoke.runGraham({ roms: dir, out: dir, names: ['kg-final'], p1: 1500, p2: 900, kill: 0 });
      const run = rep.runs[0];
      expect(run.error).toBeUndefined();
      expect(run.checks).toEqual({
        noEmulatorFailure: true,
        phase1Seen: true,
        phase2Seen: true,
        phase1Delays: true,
        phase1Fireballs: true,
        phase2Sizes: true,
        phase2FastVolley: true,
        phase2SpreadSpeeds: true,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);

  it('the final form at +25 % (against the same build without it): nothing faster before it or after its killing blow; its timers 1.25 times quicker', async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: tarBytes() }, 'bundled');
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'ds-kaizo-final-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ds-kaizo-final-'));
    try {
      const gymLate = (s: DiamondSettings) => setDiamondParam(setDiamondModEnabled(s, 'gym', true), 'gym', 'loadout', 'late');
      for (const [name, speed] of [
        ['kg-final', '25'],
        ['kg-nospeed', 'off'],
      ] as const) {
        const r = applyDiamond(rom, gymLate(setDiamondParam(kaizo(), 'kaizoGraham', 'finalSpeed', speed)), { seed: 424242, cleanRom: rom, test: true });
        fs.writeFileSync(path.join(dir, `${name}.gba`), r.rom);
        fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ targets: findGymTargets(rom) }));
      }
      const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/kaizoGraham-smoke.mjs')).href)) as Any;
      const rep = await smoke.runFinal({ roms: dir, out: dir, p1: 450, p2: 300, final: 900, kill: 3000 });
      const run = rep.runs.find((x: Any) => x.rom === 'kg-final');
      expect(run.error).toBeUndefined();
      expect(run.checks).toEqual({
        noEmulatorFailure: true,
        finalReached: true,
        normalBeforeFinal: true,
        finalRate: true,
        onlyBossParts: true,
        directorTimers: true,
        phase1Timers: true,
        defeated: true,
        unchangedAfterBlow: true,
      });
      expect(rep.runs.find((x: Any) => x.rom === 'kg-nospeed').checks).toMatchObject({ normalBeforeFinal: true, finalUnchanged: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
