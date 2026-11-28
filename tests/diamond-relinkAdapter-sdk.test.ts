// Relink adapter against the ORIGINAL relinker, on real objects: the relink SDK samples (research/sdk: hooks, a
// replacement, symbol lists, shared objects) and fusecv's Kaizo Graham (vendor/diamond/kaizoGraham). For each set the
// fixed-address link must mean, instruction by instruction, what Fuse's ReplaceLink output means
// (src/engines/diamond/relinkAdapter/equivalence.ts: same bytes outside relocations, every relocation, list entry and
// redirected vanilla entry pointing at the same target modulo addresses). Fuse's ReplaceLink is our byte-identical
// port (tests/relink.test.ts proves it on these samples), and, where its harness is present, the original itself
// through tools/re/relink-oracle.js. Then the adapted samples run in the headless emulator on a ROM with the QoL
// patch (tools/emu/scripts/kaizoGraham-smoke.mjs "sdk"). Needs AOS_ROM (and the emulator runner for the last part).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { NamedFile } from '../src/engines/types';
import { flattenEntries, loadRelinkFiles, relink, RelinkError } from '../src/engines/fuse/relink/index';
import { gameConfig } from '../src/engines/fuse/relink/game-config';
import { buildElf, le32 } from '../src/engines/fuse/relink/elf-builder';
import { dedupShared, linkFixed, RelinkAdapterError, type StubKind } from '../src/engines/diamond/relinkAdapter';
import { compareWithOriginal } from '../src/engines/diamond/relinkAdapter/equivalence';
import { applyCombinedPreset } from '../src/core';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER as RUNNER } from '../tools/tool-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(RUNNER);
const ORACLE = path.join(ROOT, 'tools/re/relink-oracle.js');
const HAVE_ORACLE = HAVE_ROM && fs.existsSync(ORACLE) && fs.existsSync(path.join(ROOT, 'research/fuse'));
const GBA = 0x08000000;
const REGION = { start: 0x087c8000, endExclusive: 0x087cc000 };

const read = (p: string): NamedFile => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });
const TARS = ['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/${n}.tar`);
const OBJS = ['game_uptime', 'sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/obj/${n}.o`);
const KAIZO = 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar';
const HAVE_SDK = TARS.every((t) => fs.existsSync(path.join(ROOT, t)));

const CASES: { name: string; files: string[] }[] = [
  ...TARS.map((t) => ({ name: path.basename(t), files: [t] })),
  ...OBJS.filter((o) => !o.endsWith('sound_play_rotate.o')).map((o) => ({ name: path.basename(o), files: [o] })),
  { name: 'the four tars of fuse-patches.md 6.6 (two hooks, the replacement, list members, shares)', files: TARS.slice(0, 4) },
  { name: 'all five tars', files: TARS },
  { name: 'all six objects', files: OBJS },
  { name: 'Kaizo Graham 0930', files: [KAIZO] },
  { name: 'Kaizo Graham 0930 + sound_grunt_heal.tar (five Graham entries and the sound function at once)', files: [KAIZO, 'research/sdk/sound_grunt_heal.tar'] },
];

function adapt(rom: Uint8Array, files: NamedFile[], stub: StubKind) {
  const objs = flattenEntries(loadRelinkFiles(files).entries);
  const cfg = gameConfig();
  const ours = linkFixed(objs, { rom, region: REGION, defaultStub: stub, references: { blSites: cfg.blSites, pointerSites: cfg.pointerSites } });
  const out = rom.slice();
  for (const w of ours.writes) out.set(w.bytes, w.addr - GBA);
  return { objs: dedupShared(objs, []), ours, out };
}

describe.skipIf(!HAVE_ROM || !HAVE_SDK)('relink adapter = the original relinker, modulo addresses (our port of ReplaceLink, AOS_ROM)', () => {
  const rom = HAVE_ROM ? new Uint8Array(fs.readFileSync(ROM_PATH!)) : new Uint8Array(0);

  for (const c of CASES) {
    it(c.name, async () => {
      const files = c.files.map(read);
      const orig = await relink(rom.slice(), files);
      expect(orig.relinked).toBe(true);
      for (const stub of ['preserve', 'r3'] as StubKind[]) {
        const { objs, ours, out } = adapt(rom, files, stub);
        const r = compareWithOriginal(objs, ours, out, { rom: orig.rom, mappings: orig.mappings, symbols: orig.symbols });
        expect(r.mismatches, `${c.name} (${stub})`).toEqual([]);
        expect(r.sections.length).toBe(ours.sections.length);
        // every write outside the region is a redirect stub at a vanilla entry the original also maps into an object
        for (const w of ours.writes.filter((x) => x.addr < REGION.start)) expect(w.kind, w.what).toBe('stub');
        expect(r.entries.length).toBe(ours.redirects.length);
      }
    });
  }

  it("refuses with the original's error where the original refuses (sound_play_rotate.o alone: its get_game_uptime is in another object)", async () => {
    const files = [read('research/sdk/obj/sound_play_rotate.o')];
    await expect(relink(rom.slice(), files)).rejects.toThrow(RelinkError);
    let msg = '';
    try {
      adapt(rom, files, 'preserve');
    } catch (e) {
      expect(e).toBeInstanceOf(RelinkAdapterError);
      msg = (e as Error).message;
    }
    expect(msg).toBe('Missing symbol: get_game_uptime');
  });

  it('Kaizo Graham: the redirect stubs and veneers the engine writes (layout.json sites, r3) and nothing else outside the slot', () => {
    const { ours } = adapt(rom, [read(KAIZO)], 'r3');
    expect(ours.redirects.map((r) => [r.site.toString(16), r.why, r.via, r.len])).toEqual([
      ['80d42a8', 'hook', 'graham_1_fsm_hook', 8],
      ['80d4860', 'replace', '_thumb_080D4860', 8],
      ['80d50e0', 'hook', 'graham1_orb_speedup', 8],
      ['80d52a8', 'replace', '_thumb_080D52A8', 8],
      ['80d5454', 'hook', 'graham2_orb_speedup', 8],
    ]);
    expect(ours.thunks.map((t) => t.site.toString(16))).toEqual(['80d42a8', '80d50e0', '80d5454']);
    expect(ours.veneers.map((v) => (v.target & ~1).toString(16))).toEqual(['8000a90', '8000e14', '803e058', '803e654', '803f17c', '803f2c8', '806bc40', '806d244', '806dff8', '806e0d0', '80d7910']);
    expect(ours.end - REGION.start).toBeLessThan(0x800); // 0x440 bytes for the 0930 file; the slot has 0x4000
  });
});

// ------------------------------------------------------------------------------------------------ the original itself
interface OracleResult {
  rom: Uint8Array | null;
  mappings: Array<[number, number, number]> | null;
  linkLog: string[];
  error: { cls: string; message: string | null } | null;
}

describe.skipIf(!HAVE_ORACLE || !HAVE_SDK)("relink adapter = Fuse's original relinker run through its page (tools/re/relink-oracle.js)", () => {
  const rom = HAVE_ROM ? new Uint8Array(fs.readFileSync(ROM_PATH!)) : new Uint8Array(0);
  // through the oracle cache (tools/re/cache, docs/re/oracle-cache.md; AOS_ORACLE_CACHE)
  const oracle = HAVE_ORACLE ? (require(path.join(ROOT, 'tools/re/cache/relink-oracle.cjs')) as { relinkOracle(o: { rom: Uint8Array; files: Array<{ name: string; data: Uint8Array }>; samples: number[] }): Promise<OracleResult> }) : null;
  for (const c of [CASES.find((x) => x.name === 'all five tars')!, CASES.find((x) => x.name === 'Kaizo Graham 0930')!]) {
    it(c.name, async () => {
      const files = c.files.map(read);
      const o = await oracle!.relinkOracle({ rom, files: files.map((f) => ({ name: f.name, data: f.bytes })), samples: [] });
      expect(o.error).toBeNull();
      const symbols = o.linkLog.map((l) => /^(.+) - ([0-9A-F]{8})$/.exec(l)).filter((m): m is RegExpExecArray => m !== null).map((m) => [m[1]!, parseInt(m[2]!, 16)] as const);
      const mappings = o.mappings!.map(([so, size, ln]) => ({ so, size, ln }));
      const { objs, ours, out } = adapt(rom, files, 'preserve');
      const r = compareWithOriginal(objs, ours, out, { rom: o.rom!, mappings, symbols });
      expect(r.mismatches).toEqual([]);
      expect(r.relocations).toBeGreaterThan(0);
    }, 300_000);
  }
});

// ------------------------------------------------------------------------------------------------ emulator
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!HAVE_EMU || !HAVE_SDK)('adapted SDK samples run in the headless emulator, on a ROM with the CopperSoul QoL patch', () => {
  it('a probe hook on the sound function counts its calls and the music stays vanilla; sound_play_rotate rotates the music by uptime', async () => {
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    const qolRom = createQolEngine().patch(rom, applyCombinedPreset('CopperSoul2026').qol!);
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/kaizoGraham-smoke.mjs')).href)) as Any;
    // outside the project: $AOS_EMU_OUT (the scratchpad) or, when that fails (a long path), the OS temp directory, like
    // the other emulator suites; removed afterwards
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'ds-relink-emu-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? fs.mkdtempSync(path.join(os.tmpdir(), 'ds-relink-emu-'));
    try {
      fs.writeFileSync(path.join(dir, 'sdk-qol.gba'), qolRom);
      // the probe: hook sound_probe 080D7910, counts in 0x0203F7E0 (kaizoGraham-roms.mjs builds the same object)
      const hw = [0xb510, 0x4c04, 0x6823, 0x3301, 0x6023, 0xf7ff, 0xfffe, 0xbc10, 0xbc08, 0x4718];
      const code = new Uint8Array(24);
      hw.forEach((h, i) => code.set([h & 255, h >>> 8], i * 2));
      code.set(le32(0x0203f7e0), 20);
      const probe = buildElf({
        file: 'probe.c',
        sections: [{ name: '.text', data: code, align: 4 }],
        symbols: [{ name: 'sound_probe', value: 1, type: 2, section: '.text' }, { name: '_thumb_080D7910' }],
        relocs: [{ section: '.text', offset: 10, type: 10, symbol: '_thumb_080D7910' }],
        comments: ['hook sound_probe 080D7910'],
      });
      for (const [name, files] of [
        ['sdk-probe', [{ name: 'probe.o', bytes: probe }]],
        ['sdk-rotate', [read('research/sdk/sound_play_rotate.tar')]],
      ] as const) {
        const { out } = adapt(qolRom, [...files], 'preserve');
        fs.writeFileSync(path.join(dir, `${name}.gba`), out);
      }
      const rep = await smoke.runSdk({ roms: dir, out: dir, frames: 600 });
      const by = (n: string) => rep.runs.find((r: Any) => r.rom === n);
      expect(by('sdk-probe').checks).toEqual({ noEmulatorFailure: true, music: true, probeCounted: true, sameMusicAsQol: true });
      expect(by('sdk-rotate').checks).toMatchObject({ noEmulatorFailure: true, music: true, rotated: true, someSongRotated: true });
      expect(rep.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
