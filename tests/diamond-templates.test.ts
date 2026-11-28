// DiamondSoul templates and allocation map:
//   * the checked-in templates are up to date with src-asm/diamond (tools/build-diamond.mjs --check; without armips
//     the source hashes are still compared);
//   * a fixture module (src-asm/diamond/_example) built into a temporary tree exercises every relocation kind, and
//     the engine's template instantiation (src/engines/diamond/template.ts) equals the build tool's own;
//   * the fixed allocation map (src/engines/diamond/layout.json) is inside the DiamondSoul block and RAM area, has no
//     internal overlap, reaches its trampolines and collides with no Fuse write range (136 traced configurations) and
//     no QoL write (30 variants), except the intentional overwrites it declares;
//   * with AOS_ROM: the core's EXPECT bytes are the clean ROM's and the DiamondSoul block is empty there.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DS_LAYOUT, DS_TEMPLATES, hexBytes, instantiateTemplate, makeResolver, templateSite, type DsModuleTemplates } from '../src/engines/diamond/index';
import { DS_MODS } from '../src/core';
import { ARMIPS } from '../tools/tool-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools/build-diamond.mjs');
const HAVE_ARMIPS = fs.existsSync(ARMIPS);
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const GBA = 0x08000000;
const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

interface ToolModule {
  configure(o: Record<string, string>): void;
  instantiateTemplate(hex: string, site: number, resolve: (e: string) => number): Uint8Array;
  makeResolver(symbols: Record<string, Record<string, string>>, base: { rom: number; ram: number }, shifts?: Record<string, number>): (e: string) => number;
  main(argv: string[]): Promise<number>;
  discoverModules(layout: unknown): { module: string; dir: string }[];
  sourceHash(mod: { module: string; dir: string }, coreExports: Record<string, string> | undefined, layout: unknown): string;
  contentHash(json: unknown): string;
}
const loadTool = async () => (await import(/* @vite-ignore */ pathToFileURL(TOOL).href)) as ToolModule;

describe('DiamondSoul templates', () => {
  it('are up to date with src-asm/diamond (node tools/build-diamond.mjs --check)', () => {
    const r = spawnSync(process.execPath, [TOOL, '--check'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(HAVE_ARMIPS ? /DiamondSoul templates are up to date/ : /full template check skipped \(source hashes match\)/);
    const h = spawnSync(process.execPath, [TOOL, '--check-hashes'], { cwd: ROOT, encoding: 'utf8' });
    expect(h.status, h.stdout + h.stderr).toBe(0);
  });

  it('the core template: slot, sites, exports and the vanilla bytes it expects', () => {
    const core = DS_TEMPLATES.core!;
    expect(core.module).toBe('core');
    expect(core.layoutVersion).toBe(DS_LAYOUT.version);
    const slot = DS_LAYOUT.modules.core!.rom[0]!;
    const code = core.templates.core_code!;
    const site = templateSite(code, { rom: DS_LAYOUT.rom.start, ram: DS_LAYOUT.ram.start });
    expect(site).toBe(slot.start);
    expect(site + code.len).toBeLessThanOrEqual(slot.endExclusive);
    expect(core.templates.core_framehook!.site).toBe('0x08043104');
    expect(core.templates.core_framehook!.hex).toBe('{u32(ds:core.ds_dispatch|1)}');
    expect(core.templates.core_stampstub!.site).toBe('0x080009A0');
    // assembled from mnemonics: .word HPDisplayUpdate and push/adds/adds/ldr pc-relative
    expect(core.expect.framehook).toEqual({ site: '0x08043104', len: 4, hex: '6d300408' });
    expect(core.expect.inputstamp).toEqual({ site: '0x080009A0', len: 8, hex: '30b5041c0d1c0c48' });
    for (const name of ['ds_hook_table', 'ds_core_opts', 'ds_dispatch', 'ds_spawn', 'ds_call_r1', 'ds_prng', 'ds_input_stamp']) expect(core.exports![name], name).toBeTruthy();
    // the hook table is 16 zero words at the start of the slot (the engine fills enabled entries)
    expect(core.symbols.ds_hook_table).toBe('0x0100');
    expect(code.hex.startsWith('0'.repeat(128))).toBe(true);
    // no template without a source module, and every template file names its module
    for (const [m, t] of Object.entries(DS_TEMPLATES)) expect(t.module).toBe(m);
  });

  it('engine instantiation == build-tool instantiation for every checked-in template, at moved bases too', async () => {
    const tool = await loadTool();
    const symbols: Record<string, Record<string, string>> = {};
    for (const [m, t] of Object.entries(DS_TEMPLATES)) symbols[m] = t.symbols;
    for (const bases of [
      { rom: 0x087b0000, ram: 0x0203f000 },
      { rom: 0x087c0000, ram: 0x0203f400 },
    ]) {
      const ours = makeResolver(symbols, bases);
      const theirs = tool.makeResolver(symbols, bases);
      for (const t of Object.values(DS_TEMPLATES)) {
        for (const [k, e] of Object.entries(t.templates)) {
          const site = templateSite(e, bases);
          const a = instantiateTemplate(e.hex, site, ours);
          const b = tool.instantiateTemplate(e.hex, site, theirs);
          expect(Buffer.from(a).equals(Buffer.from(b)), `${t.module}/${k}`).toBe(true);
          expect(a.length).toBe(e.len);
        }
      }
    }
  });

  it.skipIf(!HAVE_ARMIPS)('a fixture module builds with every relocation kind, and its templates instantiate like armips', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-tpl-'));
    try {
      const asm = path.join(tmp, 'asm');
      fs.mkdirSync(asm);
      for (const d of ['inc', 'core']) fs.cpSync(path.join(ROOT, 'src-asm/diamond', d), path.join(asm, d), { recursive: true });
      fs.cpSync(path.join(ROOT, 'src-asm/diamond/_example'), path.join(asm, 'example'), { recursive: true });
      const layout = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
      layout.modules.example = { owner: 'mod', description: 'fixture', rom: [['0x087BC000', '0x800']], ram: [['0x0203F140', '0x10', 'fixture']], hook: 10, sites: ['exampleSite'] };
      layout.sites.exampleSite = { start: '0x080BE92E', len: 2, vanilla: 'movs r0,#0x7F' };
      fs.writeFileSync(path.join(tmp, 'layout.json'), JSON.stringify(layout));
      const out = path.join(tmp, 'out');
      const r = spawnSync(process.execPath, [TOOL, '--asm-dir', asm, '--layout', path.join(tmp, 'layout.json'), '--out-dir', out, '--vendor-dir', path.join(tmp, 'vendor'), '--stub-dir', path.join(tmp, 'stub')], { encoding: 'utf8' });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.stdout).toMatch(/example: 2 template\(s\).*self-check OK/);
      const ex = JSON.parse(fs.readFileSync(path.join(out, 'example.json'), 'utf8')) as DsModuleTemplates;
      const code = ex.templates.example_code!;
      expect(code.site).toBe('DS+0xC000');
      for (const hole of ['{u32(ds:example.ex_table)}', '{u32(ds:example.ex_frame|1)}', '{u32(ds:core.ds_spawn)}', '{bl(ds:core.ds_prng)}', '{bl(ds:core.ds_call_r1)}', '{u32(dsram+0x140)}']) {
        expect(code.hex).toContain(hole);
      }
      expect(code.hex).toContain('a5a70d08'); // a fixed vanilla pointer stays literal
      expect(ex.templates.example_site).toMatchObject({ site: '0x080BE92E', hex: '3f20' });
      expect(ex.expect.examplesite).toEqual({ site: '0x080BE92E', len: 2, hex: '7f20' });
      expect(ex.frameHook).toEqual({ index: 10, label: 'ex_frame' });
      // the core built in the fixture tree equals the checked-in one, source hash included: the fixture layout only
      // adds a module and a site, and the core's hash covers only the layout slice it reads (PLAN.md rank 11)
      expect(JSON.parse(fs.readFileSync(path.join(out, 'core.json'), 'utf8'))).toEqual({ ...DS_TEMPLATES.core });
      // engine resolver: own labels from the module, core exports from the core
      const bases = { rom: 0x087b0000, ram: 0x0203f000 };
      const res = makeResolver({ core: DS_TEMPLATES.core!.symbols, example: ex.symbols }, bases);
      const bytes = instantiateTemplate(code.hex, templateSite(code, bases), res);
      const rd = (o: number) => (bytes[o]! | (bytes[o + 1]! << 8) | (bytes[o + 2]! << 16) | (bytes[o + 3]! << 24)) >>> 0;
      expect(rd(4)).toBe(0x087bc000 + parseInt(ex.symbols.ex_table!, 16) - 0xc000);
      // a broken source is reported with armips's message
      fs.writeFileSync(path.join(asm, 'example', 'example.asm'), fs.readFileSync(path.join(asm, 'example', 'example.asm'), 'utf8').replace('ldrb r2, [r0, BC_GATES]', 'ldrb r2, [r0, 0x40]'));
      const bad = spawnSync(process.execPath, [TOOL, '--asm-dir', asm, '--layout', path.join(tmp, 'layout.json'), '--out-dir', out, '--vendor-dir', path.join(tmp, 'vendor'), '--stub-dir', path.join(tmp, 'stub')], { encoding: 'utf8' });
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toMatch(/armips failed for module example/);
      // writing outside the module's slot is refused at build time
      fs.writeFileSync(path.join(asm, 'example', 'example.asm'), '.create OUT_EXAMPLE_X, DS_SLOT_SWARMS\n  .word 0\n.close\n');
      const outside = spawnSync(process.execPath, [TOOL, '--asm-dir', asm, '--layout', path.join(tmp, 'layout.json'), '--out-dir', out, '--vendor-dir', path.join(tmp, 'vendor'), '--stub-dir', path.join(tmp, 'stub')], { encoding: 'utf8' });
      expect(outside.status).not.toBe(0);
      expect(outside.stderr).toMatch(/module's own slot/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------------------------------------ hashes
// docs/speedup/PLAN.md rank 11: sourceSha256 covers only the slice of layout.json a module's build reads, and
// contentSha256 covers what the engine writes. `--check` still compares the bytes of a fresh build.
describe('DiamondSoul template hashes (per module, contentSha256)', () => {
  type Layout = {
    note: string;
    layoutVersion: number;
    modules: Record<string, { description?: string; rom?: [string, string][]; ram?: [string, string, string?][] }>;
    sites: Record<string, { start: string; len: number; vanilla?: string }>;
  };
  const readLayout = (): Layout => JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8')) as Layout;
  const hashes = async (edit: (l: Layout) => void = () => {}) => {
    const tool = await loadTool();
    const layout = readLayout();
    edit(layout);
    const out: Record<string, string> = {};
    for (const m of tool.discoverModules(layout)) out[m.module] = tool.sourceHash(m, m.module === 'core' ? undefined : DS_TEMPLATES.core!.exports, layout);
    return out;
  };
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((k) => a[k] !== b[k]).sort();

  it('every checked-in template carries the current sourceSha256 and a contentSha256 of its own content', async () => {
    const tool = await loadTool();
    const base = await hashes();
    expect(Object.keys(base).length).toBeGreaterThan(10);
    for (const [m, h] of Object.entries(base)) {
      const t = DS_TEMPLATES[m]! as DsModuleTemplates & { contentSha256?: string };
      expect(t.sourceSha256, m).toBe(h);
      expect(t.contentSha256, m).toMatch(/^[0-9a-f]{64}$/);
      expect(tool.contentHash(t), m).toBe(t.contentSha256);
    }
    // metadata is not content
    const core = DS_TEMPLATES.core!;
    expect(tool.contentHash({ ...core, note: 'x', sourceSha256: 'y', assembler: 'z' })).toBe(tool.contentHash(core));
    expect(tool.contentHash({ ...core, symbols: { ...core.symbols, ds_hook_table: '0x0104' } })).not.toBe(tool.contentHash(core));
  });

  it('a description, note or vanilla-text edit in layout.json, or reformatted hex, changes no hash', async () => {
    const base = await hashes();
    const edited = await hashes((l) => {
      l.note += ' (edited)';
      for (const m of Object.values(l.modules)) {
        if (m.description !== undefined) m.description += ' (edited)';
        for (const r of m.ram ?? []) if (r[2] !== undefined) r[2] += ' (edited)';
        for (const r of m.rom ?? []) r[0] = '0x' + parseInt(r[0], 16).toString(16).toLowerCase();
      }
      for (const s of Object.values(l.sites)) if (s.vanilla !== undefined) s.vanilla += ' (edited)';
    });
    expect(changed(base, edited)).toEqual([]);
  });

  it('moving a RAM block changes exactly the modules whose sources name it', async () => {
    const base = await hashes();
    const moved = await hashes((l) => {
      const r = l.modules.gym!.ram![0]!;
      r[0] = '0x' + (parseInt(r[0], 16) + 0x10).toString(16);
    });
    // independent scan: every module directory that names DS_RAM_GYM, plus the gym itself
    const naming = new Set(['gym']);
    const tool = await loadTool();
    for (const m of tool.discoverModules(readLayout())) {
      const dir = path.join(ROOT, 'src-asm/diamond', m.dir);
      const texts = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
      if (texts.some((t) => /\bDS_RAM_GYM\b/i.test(t))) naming.add(m.module);
    }
    expect(naming.has('chaosDvd') && naming.has('weaponPerKill')).toBe(true);
    expect(changed(base, moved)).toEqual([...naming].sort());
    expect(changed(base, moved).length).toBeLessThan(Object.keys(base).length);
    // a global input (layoutVersion) still changes every module
    expect(changed(base, await hashes((l) => (l.layoutVersion += 1)))).toEqual(Object.keys(base).sort());
  });

  it('a new module with its own slot and site changes no existing hash', async () => {
    const base = await hashes();
    const more = await hashes((l) => {
      l.modules.zzFixture = { description: 'fixture', rom: [['0x087CF000', '0x100']], ram: [['0x0203F7E0', '0x8', 'fixture']] } as Layout['modules'][string];
      l.sites.zzFixtureSite = { start: '0x080BE92E', len: 2 };
    });
    expect(changed(base, more)).toEqual([]);
  });

  it('a hand-edited template fails --check-hashes (contentSha256) and, with armips, --check (bytes)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-hash-'));
    try {
      const out = path.join(tmp, 'out');
      fs.cpSync(path.join(ROOT, 'src/engines/diamond/templates'), out, { recursive: true });
      fs.cpSync(path.join(ROOT, 'vendor/diamond'), path.join(tmp, 'vendor'), { recursive: true });
      fs.cpSync(path.join(ROOT, 'vendor-stub/diamond'), path.join(tmp, 'stub'), { recursive: true });
      const dirs = ['--out-dir', out, '--vendor-dir', path.join(tmp, 'vendor'), '--stub-dir', path.join(tmp, 'stub')];
      const run = (flag: string) => spawnSync(process.execPath, [TOOL, flag, ...dirs], { cwd: ROOT, encoding: 'utf8' });
      expect(run('--check-hashes').status).toBe(0);
      const f = path.join(out, 'gym.json');
      const j = JSON.parse(fs.readFileSync(f, 'utf8')) as DsModuleTemplates;
      const [key, t] = Object.entries(j.templates)[0]!;
      // flip one literal byte (the first hex digit outside a hole)
      const i = t.hex.search(/[0-9a-f]/);
      j.templates[key] = { ...t, hex: t.hex.slice(0, i) + (t.hex[i] === '0' ? '1' : '0') + t.hex.slice(i + 1) };
      fs.writeFileSync(f, JSON.stringify(j, null, 1) + '\n');
      const h = run('--check-hashes');
      expect(h.status).toBe(1);
      expect(h.stderr).toMatch(/gym\.json: contentSha256 does not match/);
      if (HAVE_ARMIPS) {
        const c = run('--check');
        expect(c.status).toBe(1);
        expect(c.stderr).toMatch(/gym\.json differs from a fresh build/);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------------------------------------ allocation map
describe('DiamondSoul allocation map (layout.json, design section 5)', () => {
  const L = DS_LAYOUT;
  type R = { id: string; s: number; e: number; kind: string; owned?: string };
  const ranges: R[] = [];
  for (const [id, m] of Object.entries(L.modules)) m.rom.forEach((r, i) => ranges.push({ id: `${id}#${i}`, s: r.start, e: r.endExclusive, kind: 'slot' }));
  for (const [id, r] of Object.entries(L.sites)) ranges.push({ id: `site:${id}`, s: r.start, e: r.endExclusive, kind: 'site' });
  for (const [id, r] of Object.entries(L.trampolines)) ranges.push({ id: `tramp:${id}`, s: r.start, e: r.endExclusive, kind: 'tramp' });
  for (const [id, r] of Object.entries(L.owned)) ranges.push({ id: `owned:${id}`, s: r.start, e: r.endExclusive, kind: 'owned', owned: id });

  it('slots inside the DiamondSoul block, RAM inside 0x0203F000-0x0203F7FF, no overlaps, every module and mod accounted for', () => {
    expect(L.rom).toEqual({ start: 0x087b0000, endExclusive: 0x087d0000 });
    expect(L.ram).toEqual({ start: 0x0203f000, endExclusive: 0x0203f800 });
    const slots = ranges.filter((r) => r.kind === 'slot').sort((a, b) => a.s - b.s);
    for (const r of slots) expect(r.s >= L.rom.start && r.e <= L.rom.endExclusive, r.id).toBe(true);
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.s >= slots[i - 1]!.e, `${slots[i - 1]!.id} / ${slots[i]!.id}`).toBe(true);
    const fixed = ranges.filter((r) => r.kind !== 'slot').sort((a, b) => a.s - b.s);
    for (let i = 1; i < fixed.length; i++) expect(fixed[i]!.s >= fixed[i - 1]!.e, `${fixed[i - 1]!.id} / ${fixed[i]!.id}`).toBe(true);
    const ram = Object.entries(L.modules).flatMap(([id, m]) => m.ram.map((r) => ({ id, ...r }))).sort((a, b) => a.start - b.start);
    for (const r of ram) expect(r.start >= L.ram.start && r.endExclusive <= L.ram.endExclusive, r.id).toBe(true);
    for (let i = 1; i < ram.length; i++) expect(ram[i]!.start >= ram[i - 1]!.endExclusive, `${ram[i - 1]!.id} / ${ram[i]!.id}`).toBe(true);
    // the core's state block starts the RAM area (power-on clear, canary at the end)
    expect(L.modules.core!.ram[0]!.start).toBe(0x0203f000);
    expect(L.modules.core!.ram.at(-1)!).toMatchObject({ start: 0x0203f7f0, endExclusive: 0x0203f800 });
    // hook indices unique and below the table size
    const hooks = Object.values(L.modules).filter((m) => m.hook !== null).map((m) => m.hook!);
    expect(new Set(hooks).size).toBe(hooks.length);
    for (const h of hooks) expect(h >= 0 && h < L.hookCount).toBe(true);
    // every site, trampoline and owned range is referenced by a module; every mod's modules exist
    const used = new Set(Object.values(L.modules).flatMap((m) => [...m.sites, ...m.trampolines, ...m.owned]));
    for (const id of [...Object.keys(L.sites), ...Object.keys(L.trampolines), ...Object.keys(L.owned)]) expect(used.has(id), id).toBe(true);
    for (const m of DS_MODS) for (const mod of m.modules) expect(L.modules[mod], `${m.id}: ${mod}`).toBeTruthy();
  });

  it('every BL site reaches its trampoline (Thumb BL +-4 MiB) and every trampoline is 4-byte aligned', () => {
    for (const [id, s] of Object.entries(L.sites)) {
      if (!s.trampoline) continue;
      const t = L.trampolines[s.trampoline]!;
      const d = t.start - (s.start + 4);
      expect(d >= -0x400000 && d < 0x400000, id).toBe(true);
      expect(t.start % 4, s.trampoline).toBe(0);
    }
  });

  it('collides with no Fuse write (136 configurations) and no QoL write (30 variants), except the declared overwrites', () => {
    const fuse = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/fuse-rom-usage.json'), 'utf8')) as { patchedRanges: { start: string; endExclusive: string; feature: string; optionKey: string }[] };
    const qol = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/qol-writes.json'), 'utf8')) as {
      default?: { gba: string; len: number; feature: string }[];
      variants: Record<string, { writes?: { gba: string; len: number; feature: string }[]; directStores?: { gba: string; len?: number; feature?: string }[] }>;
    };
    const ext: { s: number; e: number; who: string }[] = fuse.patchedRanges.map((r) => ({ s: parseInt(r.start, 16), e: parseInt(r.endExclusive, 16), who: `fuse:${r.feature} [${r.optionKey}]` }));
    for (const w of qol.default ?? []) ext.push({ s: parseInt(w.gba, 16), e: parseInt(w.gba, 16) + w.len, who: `qol:${w.feature}` });
    for (const [name, v] of Object.entries(qol.variants)) {
      for (const w of v.writes ?? []) ext.push({ s: parseInt(w.gba, 16), e: parseInt(w.gba, 16) + w.len, who: `qol:${w.feature} [${name}]` });
      for (const w of v.directStores ?? []) ext.push({ s: parseInt(w.gba, 16), e: parseInt(w.gba, 16) + (w.len ?? 1), who: `qol-direct:${w.feature ?? ''} [${name}]` });
    }
    expect(ext.length).toBeGreaterThan(30000);
    // declared owners of the intentional overwrites
    const allowed: Record<string, RegExp> = {
      markers: /^fuse:/,
      enNamePtrs: /^fuse:Enemy stat rando/,
      qolCodePool: /^qol/,
      // weapon per kill (2026-10-21): the pool weapons get their vanilla stats, names and icons back after Fuse weaponstat
      weaponTable: /^fuse:(WeaponStatRando|Shop price rando)/,
      weaponNames: /^fuse:WeaponStatRando/,
      weaponIcons: /^fuse:WeaponStatRando/,
    };
    const conflicts: string[] = [];
    for (const r of ranges) {
      for (const x of ext) {
        if (x.s < r.e && r.s < x.e && !(r.owned && allowed[r.owned]!.test(x.who))) conflicts.push(`${r.id} ${H(r.s)}..${H(r.e - 1)} vs ${x.who} ${H(x.s)}..${H(x.e - 1)}`);
      }
    }
    expect([...new Set(conflicts)].slice(0, 10)).toEqual([]);
  });

  it('tools/re/diamond/ds-alloc-check.mjs (the design map, with the ROM when AOS_ROM is set) reports no conflict', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/re/diamond/ds-alloc-check.mjs'), ...(HAVE_ROM ? ['--rom', ROM_PATH!] : [])], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('OK: no conflicts');
  });

  it.skipIf(!HAVE_ROM)('the core EXPECT bytes are the clean ROM\'s, and the DiamondSoul block is empty there (AOS_ROM)', () => {
    const rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    for (const t of Object.values(DS_TEMPLATES)) {
      for (const [k, e] of Object.entries(t.expect)) {
        const at = parseInt(e.site, 16) - GBA;
        expect(Buffer.from(rom.subarray(at, at + e.len)).toString('hex'), `${t.module}/${k}`).toBe(Buffer.from(hexBytes(e.hex)).toString('hex'));
      }
    }
    let nz = 0;
    for (let i = L.rom.start - GBA; i < L.rom.endExclusive - GBA; i++) if (rom[i]) nz++;
    expect(nz).toBe(0);
  });
});
