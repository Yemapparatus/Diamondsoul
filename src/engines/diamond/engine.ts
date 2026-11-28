// The DiamondSoul engine (docs/DIAMONDSOUL-DESIGN.md 2.3, docs/DIAMONDSOUL.md "Engine"). Runs last on the final ROM:
//   1. normalize the settings; pick the mods to apply (on, implemented, test-only ones only in test runs);
//   2. pre-check the input (DiamondSoul block empty; every vanilla site holds its EXPECT bytes when it is written;
//      trampolines equal the clean ROM; the frame-hook literal is free);
//   3. write the core and every needed module's slot templates, the hook table and the core options;
//   4. run each mod's apply (its own seeded RNG stream, option blocks, vanilla sites, strings, spoiler lines);
//   5. write the header (signature, layout version, applied-mod bits, settings hash of what was applied) and the
//      credit text (licence-relevant credits first; a text that does not fit its slot is refused, never cut).
// A production run (ctx.test === false) normalizes the settings without test variants, exactly like the production
// link parser, so a stale or hand-made test value can never reach a race ROM.
// Every write goes through DsWriter, which refuses anything outside the fixed allocation map (layout.json) of the
// writing mod's modules. With no mod to apply, nothing is written and the input itself is returned.

import type { Bytes, DiamondContext, DiamondResult, DiamondSettings, DiamondWrite, DsModId, DsParamValue } from '../types';
import { DS_MODS, dsMod, modulesNeeded, withCompanionModules, type DsCredit, type DsModDef } from '../../core/diamond/registry';
import { arenaView, normalizeDiamondSettings, type NormalizedDiamondSettings } from '../../core/diamond/settings';
import { diamondAppliedHash } from '../../core/diamond/codec';
import { crc32 } from '../../core/rom';
import type { DsModApi, DsModImpl } from './api';
import { DiamondError, hex32 } from './errors';
import { moduleWriteRanges, type DsLayout, type DsRange } from './layout';
import { dsRng } from './rng';
import { hexBytes, instantiateTemplate, makeResolver, templateSite, type DsModuleTemplates } from './template';

const GBA = 0x08000000;
export const DS_HEADER_MAGIC = 'DSOUL';
export const HEADER_FLAG_TEST = 1;
export const HEADER_FLAG_RESTAMP = 2;

export interface DiamondEngineDeps {
  layout: DsLayout;
  templates: Readonly<Record<string, DsModuleTemplates>>;
  impls: readonly DsModImpl[];
}

// ------------------------------------------------------------------------------------------------ writer
type AllowKind = 'slot' | 'site' | 'trampoline' | 'owned' | 'engine';
interface Allowed {
  range: DsRange;
  kind: AllowKind;
  id: string;
  module: string;
}

class DsWriter {
  /** owner -> sorted list of [start, end) (merged at the end). */
  private readonly log = new Map<string, [number, number][]>();
  /** Fixed-site bytes already written: address -> [owner, value]. */
  private readonly fixed = new Map<number, [string, number]>();
  private readonly checked = new Set<string>();

  constructor(
    readonly out: Bytes,
    readonly input: Bytes,
    readonly layout: DsLayout,
    readonly expects: { site: number; bytes: Uint8Array; module: string; key: string }[],
    readonly cleanRom: Bytes | undefined,
  ) {}

  write(owner: string, allowed: readonly Allowed[], addr: number, bytes: ArrayLike<number>): void {
    const len = bytes.length;
    if (!len) return;
    const end = addr + len;
    if (addr < GBA || end - GBA > this.out.length) throw new DiamondError('WRITE_OUTSIDE_ALLOCATION', `${owner}: write at ${hex32(addr)} is outside the ROM.`, owner, addr);
    // every byte must fall in one allowed range (a write may not straddle two kinds)
    const a = allowed.find((x) => addr >= x.range.start && end <= x.range.endExclusive);
    if (!a) {
      throw new DiamondError(
        'WRITE_OUTSIDE_ALLOCATION',
        `${owner}: write at ${hex32(addr)}..${hex32(end - 1)} is outside its allocation (layout.json: ${[...new Set(allowed.map((x) => x.module))].join(', ')}).`,
        owner,
        addr,
      );
    }
    if (a.kind === 'site') this.checkSite(owner, a, addr, end);
    if (a.kind === 'trampoline') this.checkTrampoline(owner, a);
    if (a.kind === 'site' || a.kind === 'trampoline') {
      for (let i = 0; i < len; i++) {
        const prev = this.fixed.get(addr + i);
        const v = bytes[i]! & 255;
        if (prev && prev[0] !== owner && prev[1] !== v) {
          throw new DiamondError('WRITE_CONFLICT', `${owner} and ${prev[0]} write different bytes at ${hex32(addr + i)}.`, owner, addr + i);
        }
        this.fixed.set(addr + i, [owner, v]);
      }
    }
    const o = addr - GBA;
    for (let i = 0; i < len; i++) this.out[o + i] = bytes[i]! & 255;
    const list = this.log.get(owner) ?? [];
    list.push([addr, end]);
    this.log.set(owner, list);
  }

  private checkSite(owner: string, a: Allowed, addr: number, end: number): void {
    for (let p = addr; p < end; p++) {
      const e = this.expects.find((x) => p >= x.site && p < x.site + x.bytes.length);
      if (!e) {
        throw new DiamondError(
          'NO_EXPECT',
          `${owner}: ${hex32(p)} (site ${a.id}) has no EXPECT entry; declare the vanilla bytes with an OUT_EXPECT_* output in src-asm/diamond.`,
          owner,
          p,
        );
      }
      const k = `${e.module}/${e.key}`;
      if (this.checked.has(k)) continue;
      const o = e.site - GBA;
      for (let i = 0; i < e.bytes.length; i++) {
        if (this.input[o + i] !== e.bytes[i]) {
          throw new DiamondError(
            'SITE_CHANGED',
            `${dsMod(owner)?.title ?? owner}: the ROM at ${hex32(e.site + i)} (site ${a.id}: ${this.layout.sites[a.id]?.vanilla ?? 'vanilla code'}) is not what DiamondSoul expects; an IPS patch or another tool changed it. Remove that patch or turn this DiamondSoul mod off.`,
            owner,
            e.site + i,
          );
        }
      }
      this.checked.add(k);
    }
  }

  /**
   * A trampoline overwrites bytes the game never shows (the end of the French string block). They must still be the
   * clean ROM's: compared with the clean ROM when the caller has it, else with the checksum layout.json records for
   * them (an input that is not the clean USA ROM, e.g. another hack under Fuse).
   */
  private checkTrampoline(owner: string, a: Allowed): void {
    const k = `tramp/${a.id}`;
    if (this.checked.has(k)) return;
    const changed = (p: number): never => {
      throw new DiamondError(
        'TRAMPOLINE_CHANGED',
        `${dsMod(owner)?.title ?? owner}: the trampoline slot ${hex32(a.range.start)} (unused text of the original game) was changed by another patch, and DiamondSoul would overwrite it. Remove that patch or turn this DiamondSoul mod off.`,
        owner,
        p,
      );
    };
    if (this.cleanRom) {
      for (let p = a.range.start; p < a.range.endExclusive; p++) if (this.input[p - GBA] !== this.cleanRom[p - GBA]) changed(p);
    } else {
      const want = this.layout.trampolines[a.id]?.vanillaCrc32;
      if (want === null || want === undefined) throw new DiamondError('BAD_REFERENCE', `Trampoline ${a.id} has no vanillaCrc32 in layout.json.`, owner, a.range.start);
      if (crc32(this.input.subarray(a.range.start - GBA, a.range.endExclusive - GBA)) >>> 0 !== want) changed(a.range.start);
    }
    this.checked.add(k);
  }

  writes(): DiamondWrite[] {
    const out: DiamondWrite[] = [];
    for (const [owner, list] of this.log) {
      list.sort((x, y) => x[0] - y[0]);
      let cur: [number, number] | null = null;
      for (const r of list) {
        if (cur && r[0] <= cur[1]) cur[1] = Math.max(cur[1], r[1]);
        else {
          if (cur) out.push({ start: cur[0], endExclusive: cur[1], owner });
          cur = [r[0], r[1]];
        }
      }
      if (cur) out.push({ start: cur[0], endExclusive: cur[1], owner });
    }
    return out.sort((x, y) => x.start - y.start || (x.owner < y.owner ? -1 : 1));
  }
}

// ------------------------------------------------------------------------------------------------ engine
function rd32(b: Bytes, addr: number): number {
  const o = addr - GBA;
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}
const u32le = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

function templatesFor(deps: DiamondEngineDeps, module: string, mod: DsModDef): DsModuleTemplates {
  const t = deps.templates[module];
  if (!t || t.placeholder) {
    throw new DiamondError('TEMPLATES_MISSING', `${mod.title}: the code of module "${module}" has not been built (src-asm/diamond, node tools/build-diamond.mjs).`, mod.id);
  }
  if (t.stub) {
    throw new DiamondError(
      'NOT_INCLUDED',
      `${mod.title}: its code is derived from ${deps.layout.modules[module]?.vendor ?? 'third-party'} work and is not included in this build (no permission recorded yet).`,
      mod.id,
    );
  }
  if (t.layoutVersion !== deps.layout.version) {
    throw new DiamondError('TEMPLATES_MISSING', `Module "${module}" was built for layout ${t.layoutVersion}, the engine uses layout ${deps.layout.version}; rebuild the templates.`, mod.id);
  }
  return t;
}

/** The modules a mod writes with these parameters, plus the core when one of them has a frame hook or calls into the core. */
function modulesOf(deps: DiamondEngineDeps, def: DsModDef, params: Readonly<Record<string, DsParamValue>>): string[] {
  const mods = modulesNeeded(def, params);
  const needsCore = mods.some((m) => deps.layout.modules[m]?.hook !== null && deps.layout.modules[m]?.hook !== undefined) ||
    mods.some((m) => {
      const t = deps.templates[m];
      return t ? Object.values(t.templates).some((x) => x.hex.includes('ds:core.')) : false;
    });
  return needsCore ? ['core', ...mods] : mods;
}

export function applyDiamondWith(deps: DiamondEngineDeps, rom: Bytes, settings: DiamondSettings | null | undefined, ctx: DiamondContext): DiamondResult {
  const empty = (warnings: string[] = []): DiamondResult => ({ rom, spoiler: [], warnings, writes: [], credits: [], testBuild: false });
  // a production run reads the settings like the production link parser: test variants back to their normal values
  const allowTest = ctx.test !== false;
  const full: NormalizedDiamondSettings = normalizeDiamondSettings(settings ?? null);
  const n: NormalizedDiamondSettings = allowTest ? full : normalizeDiamondSettings(settings ?? null, { allowTest: false });
  if (!n.enabled) return empty();
  const warnings: string[] = [];
  const implById = new Map(deps.impls.map((m) => [m.id, m]));
  const applied: DsModDef[] = [];
  for (const def of DS_MODS) {
    if (!full.mods[def.id].enabled) continue;
    if (def.testOnly && !def.practice && !allowTest) {
      warnings.push(`DiamondSoul: ${def.title} is a test-build option and was ignored here.`);
      continue;
    }
    if (!allowTest && JSON.stringify(full.mods[def.id].params) !== JSON.stringify(n.mods[def.id].params)) {
      warnings.push(`DiamondSoul: ${def.title} uses test variants; this build uses the normal values instead.`);
    }
    const impl = implById.get(def.id);
    if (!impl || !impl.implemented) {
      warnings.push(`DiamondSoul: ${def.title} is not implemented yet, so it changed nothing.`);
      continue;
    }
    // a mod whose every code module is a third-party module this build does not include (a public build without the
    // author's permission, e.g. the Balore challenge = an arena effect only) changes nothing: it is not applied, so
    // the ROM, the header and the markers equal those without it
    const ms = modulesNeeded(def, n.mods[def.id].params);
    if (ms.length > 0 && ms.every((m) => deps.templates[m]?.stub && def.optionalModules?.[m] !== undefined)) {
      warnings.push(`DiamondSoul: ${def.title}: ${ms.join(', ')} is not included in this build, so it changed nothing.`);
      continue;
    }
    applied.push(def);
  }
  if (!applied.length) return empty(warnings);

  const L = deps.layout;
  if (rom.length < L.rom.endExclusive - GBA) throw new DiamondError('ROM_TOO_SMALL', `The ROM is ${rom.length} bytes; DiamondSoul needs at least ${L.rom.endExclusive - GBA}.`);
  // the DiamondSoul block must be empty
  for (let o = L.rom.start - GBA; o < L.rom.endExclusive - GBA; o++) {
    if (rom[o] !== 0) throw new DiamondError('DS_BLOCK_USED', `The DiamondSoul ROM block (${hex32(L.rom.start)}-${hex32(L.rom.endExclusive - 1)}) is not empty at ${hex32(o + GBA)}: this ROM already has DiamondSoul or another patch there.`, null, o + GBA);
  }

  // modules to write, templates, symbol tables, expects
  const testBuild = applied.some((d) => d.testOnly === true);
  const moduleOrder: string[] = [];
  const modsOfMod = new Map<DsModId, string[]>();
  for (const def of applied) {
    let ms = modulesOf(deps, def, n.mods[def.id].params);
    // an optional module this build does not include (public build, no permission): that part is left out
    const missing = ms.filter((m) => deps.templates[m]?.stub && def.optionalModules?.[m] !== undefined);
    if (missing.length) {
      warnings.push(`DiamondSoul: ${def.title}: ${missing.join(', ')} is not included in this build, so that part was left out.`);
      ms = ms.filter((m) => !missing.includes(m));
      if (ms.length === 1 && ms[0] === 'core') ms = [];
    }
    // companion modules follow their shared module (only where it is written: never in a build without it)
    ms = withCompanionModules(ms, (id) => n.mods[id].params);
    modsOfMod.set(def.id, ms);
    for (const m of ms) if (!moduleOrder.includes(m)) moduleOrder.push(m);
  }
  moduleOrder.sort((a, b) => (a === 'core' ? -1 : b === 'core' ? 1 : 0));
  const tpl: Record<string, DsModuleTemplates> = {};
  const owners = new Map<string, DsModDef>();
  for (const def of applied) for (const m of modsOfMod.get(def.id)!) if (!owners.has(m)) owners.set(m, def);
  for (const m of moduleOrder) {
    if (!L.modules[m]) throw new DiamondError('BAD_REFERENCE', `Unknown DiamondSoul module "${m}".`);
    // a module with neither a slot nor sites needs no templates (nothing to assemble)
    const lm = L.modules[m]!;
    if (lm.rom.length === 0 && lm.sites.length === 0 && lm.trampolines.length === 0) continue;
    if (deps.templates[m] || lm.rom.length || lm.sites.length) tpl[m] = templatesFor(deps, m, owners.get(m)!);
  }
  const symbols: Record<string, Record<string, string>> = {};
  for (const [m, t] of Object.entries(tpl)) symbols[m] = t.symbols;
  const bases = { rom: L.rom.start, ram: L.ram.start };
  const resolve = makeResolver(symbols, bases);
  const expects = Object.entries(tpl).flatMap(([m, t]) =>
    Object.entries(t.expect).map(([key, e]) => ({ site: parseInt(e.site, 16), bytes: hexBytes(e.hex), module: m, key })),
  );

  const out = rom.slice();
  const w = new DsWriter(out, rom, L, expects, ctx.cleanRom);
  const allowedFor = (modules: readonly string[]): Allowed[] => modules.flatMap((m) => moduleWriteRanges(L, m).map((x) => ({ ...x, module: m })));
  const engineAllowed: Allowed[] = [
    ...allowedFor(['core']),
    ...['header', 'credits'].flatMap((m) => L.modules[m]!.rom.map((r) => ({ range: r, kind: 'engine' as const, id: m, module: m }))),
  ];

  // frame-hook literal must still be vanilla (core expect), else another per-frame hook owns it
  if (tpl.core) {
    const fh = L.sites.frameHook!;
    const e = tpl.core.expect.framehook;
    const want = e ? hexBytes(e.hex) : null;
    if (want && want.some((b, i) => rom[fh.start - GBA + i] !== b)) {
      throw new DiamondError('FRAME_HOOK_TAKEN', `The per-frame hook at ${hex32(fh.start)} is already used by another patch (for example Xanthus's XanHooks); DiamondSoul cannot add its own.`, 'core', fh.start);
    }
  }

  const writeTemplate = (owner: string, allowed: readonly Allowed[], m: string, key: string) => {
    const t = tpl[m]?.templates[key];
    if (!t) throw new DiamondError('BAD_REFERENCE', `${owner}: module "${m}" has no template "${key}".`, owner);
    const site = templateSite(t, bases);
    w.write(owner, allowed, site, instantiateTemplate(t.hex, site, resolve));
  };

  // core + module slot templates, hook table, core options
  const coreAllowed = allowedFor(['core']);
  if (tpl.core) {
    for (const key of Object.keys(tpl.core.templates)) writeTemplate('core', coreAllowed, 'core', key);
  }
  for (const m of moduleOrder) {
    if (m === 'core' || !tpl[m]) continue;
    const allowed = allowedFor([m]);
    for (const [key, t] of Object.entries(tpl[m]!.templates)) if (t.site.startsWith('DS+')) writeTemplate(m, allowed, m, key);
    const fh = tpl[m]!.frameHook;
    if (fh) {
      if (!tpl.core) throw new DiamondError('BAD_REFERENCE', `Module "${m}" has a frame hook but the core is not loaded.`);
      if (fh.index < 0 || fh.index >= L.hookCount) throw new DiamondError('BAD_REFERENCE', `Module "${m}": hook index ${fh.index} out of range.`);
      const table = resolve('ds:core.ds_hook_table');
      w.write('core', coreAllowed, table + 4 * fh.index, u32le(resolve(`ds:${m}.${fh.label}|1`)));
    }
  }
  if (tpl.core) w.write('core', coreAllowed, resolve('ds:core.ds_core_opts'), [testBuild ? 1 : 0]);

  // mods
  const spoiler: string[] = [];
  const notes: string[] = [];
  const creditList: { line: string; licence: boolean }[] = [];
  const appliedIds = applied.map((d) => d.id);
  // the arena view of the applied mods only (a switched-on mod that is not implemented contributes nothing)
  const appliedSettings: DiamondSettings = {
    enabled: true,
    mods: Object.fromEntries(appliedIds.map((id) => [id, { enabled: true, params: { ...n.mods[id].params } }])),
  };
  const makeApi = (def: DsModDef, modules: readonly string[]): DsModApi => {
    // a mod may read core symbols but never write the core (the engine writes it)
    const allowed = allowedFor(modules.filter((m) => m !== 'core'));
    const own = new Set(modules);
    const check = (m: string) => {
      if (!own.has(m)) throw new DiamondError('BAD_REFERENCE', `${def.title}: module "${m}" is not one of its modules (${modules.join(', ')}).`, def.id);
    };
    const params: Readonly<Record<string, DsParamValue>> = n.mods[def.id].params;
    return {
      id: def.id,
      def,
      params,
      settings: n,
      applied: appliedIds,
      ctx,
      input: rom,
      rom: out,
      layout: L,
      testBuild,
      arena: () => arenaView(appliedSettings),
      rng: (sub?: string) => {
        if (sub !== undefined && !/^[\w.-]+(\/[\w.-]+)*$/.test(sub)) throw new DiamondError('BAD_REFERENCE', `${def.title}: bad RNG sub-tag "${sub}".`, def.id);
        return dsRng(sub ? `${def.id}/${sub}` : def.id, ctx.seed);
      },
      symbol: (m, label) => {
        if (m !== 'core') check(m);
        return resolve(`ds:${m}.${label}`);
      },
      writeTemplate: (m, key) => {
        check(m);
        writeTemplate(def.id, allowed, m, key);
      },
      write: (addr, bytes) => w.write(def.id, allowed, addr, bytes),
      writeU8: (addr, v) => w.write(def.id, allowed, addr, [v & 255]),
      writeU16: (addr, v) => w.write(def.id, allowed, addr, [v & 255, (v >>> 8) & 255]),
      writeU32: (addr, v) => w.write(def.id, allowed, addr, u32le(v)),
      writeAt: (m, label, offset, bytes) => {
        check(m);
        w.write(def.id, allowed, resolve(`ds:${m}.${label}`) + offset, bytes);
      },
      readU8: (addr) => out[addr - GBA]!,
      readU16: (addr) => out[addr - GBA]! | (out[addr - GBA + 1]! << 8),
      readU32: (addr) => rd32(out, addr),
      spoiler: (line) => spoiler.push(`  ${line}`),
      warn: (msg) => warnings.push(`DiamondSoul: ${msg}`),
      note: (msg) => notes.push(msg),
    };
  };
  // shared modules first: the mod named like the module writes its module-wide configuration (even when off)
  for (const m of moduleOrder) {
    const owner = implById.get(m as DsModId);
    const ownerDef = dsMod(m);
    if (!owner || !ownerDef || !owner.implemented || !owner.applyModule || !tpl[m]) continue;
    owner.applyModule(makeApi(ownerDef, withCompanionModules(modulesOf(deps, ownerDef, n.mods[ownerDef.id].params), (id) => n.mods[id].params)));
  }
  for (const def of applied) {
    implById.get(def.id)!.apply(makeApi(def, modsOfMod.get(def.id)!));
    for (const c of def.credits) {
      // a credit tied to a code module counts only when that module is written for this mod (e.g. Xanthus's room
      // effects for a challenge whose arena effect is off, or left out of a public build)
      if (c.module && !modsOfMod.get(def.id)!.includes(c.module)) continue;
      const line = creditLine(c);
      if (!creditList.some((x) => x.line === line)) creditList.push({ line, licence: creditIsLicenceRelevant(L, c) });
    }
  }
  // licence-relevant credits (code derived from third-party work that has no licence) first, then registry order
  const credits = [...creditList.filter((c) => c.licence), ...creditList.filter((c) => !c.licence)].map((c) => c.line);

  // header and credit text. The settings hash covers exactly what the engine read: the applied mods and the owners
  // of the shared modules they use (their "Shared" parameters are written even when the owner itself is off).
  const readMods = new Set<DsModId>(appliedIds);
  for (const m of moduleOrder) {
    const owner = implById.get(m as DsModId);
    const ownerDef = dsMod(m);
    if (owner && ownerDef && owner.implemented && owner.applyModule && tpl[m]) readMods.add(ownerDef.id);
  }
  const hash = diamondAppliedHash(
    n,
    DS_MODS.filter((d) => readMods.has(d.id)).map((d) => ({ id: d.id, applied: appliedIds.includes(d.id) })),
  );
  let bits = 0;
  for (const d of applied) bits |= d.code < 32 ? 1 << d.code : 0;
  const creditSlot = L.modules.credits!.rom[0]!;
  const creditText = ascii(diamondCreditText(credits));
  if (creditText.length + 1 > creditSlot.endExclusive - creditSlot.start) {
    // never cut: the credit of third-party-derived code must be in the ROM (design section 6)
    throw new DiamondError(
      'CREDITS_TOO_LONG',
      `The DiamondSoul credit text needs ${creditText.length + 1} bytes; its slot at ${hex32(creditSlot.start)} holds ${creditSlot.endExclusive - creditSlot.start}. Shorten the credits or enlarge the slot (layout.json).`,
      'credits',
      creditSlot.start,
    );
  }
  const creditAddr = creditSlot.start;
  w.write('credits', engineAllowed, creditAddr, [...creditText, 0]);
  const header: number[] = [...ascii(DS_HEADER_MAGIC, 5), 0, L.version, (testBuild ? HEADER_FLAG_TEST : 0) | (n.restampMarkers ? HEADER_FLAG_RESTAMP : 0)];
  header.push(...u32le(bits >>> 0), ...u32le(hash), ...u32le(creditAddr), ...u32le(tpl.core ? resolve('ds:core.ds_hook_table') : 0), ...u32le(L.ram.start));
  w.write('header', engineAllowed, L.modules.header!.rom[0]!.start, header);

  const lines = [`DiamondSoul: applied (layout ${L.version}, settings hash ${hash.toString(16).toUpperCase().padStart(8, '0')})`];
  if (testBuild) lines.push('  TEST BUILD (DiamondSoul debug features) - not for races');
  lines.push(...spoiler);
  for (const nline of notes) lines.push(`  Not in effect: ${nline}`);
  return { rom: out, spoiler: lines, warnings, writes: w.writes(), credits, testBuild };
}

/** "who: what" of one credit (the spoiler's Credits section and the in-ROM text use the same words). */
export const creditLine = (c: DsCredit): string => `${c.who}: ${c.what}`;

/**
 * The credit belongs to a code module derived from third-party work (layout.json "vendor"), or to third-party code
 * linked as is (DsCredit.thirdParty: fusecv's Kaizo Graham objects): it goes first.
 */
export const creditIsLicenceRelevant = (layout: DsLayout, c: DsCredit): boolean => !!(c.module && (layout.modules[c.module]?.vendor || c.thirdParty));

/** The in-ROM credit text for these credit lines (written NUL-terminated into the credits slot). */
export const diamondCreditText = (credits: readonly string[]): string => `DiamondSoul. ${credits.length ? credits.join('. ') + '.' : ''}`;

function ascii(text: string, max = Infinity): number[] {
  const out: number[] = [];
  for (const ch of text) {
    if (out.length >= max) break;
    const c = ch.charCodeAt(0);
    out.push(c >= 32 && c < 127 ? c : 0x3f);
  }
  return out;
}
