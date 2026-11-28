// The combined pipeline (docs/ARCHITECTURE.md "Pipeline"): Fuse and the QoL patch in the chosen order, the palette
// mod merged in where it does not touch their bytes (docs/PALETTES.md), then the DiamondSoul layer and, when it wrote
// anything, Fuse's naming-screen markers recomputed over the final ROM (docs/DIAMONDSOUL.md). The engines are
// injected, so the same code runs in the browser and in Node tests (the DiamondSoul layer is loaded lazily when a
// DiamondSoul mod is on and none was injected).

import {
  FUSE_CHECKSUM_WARNING_PREFIX,
  type Bytes,
  type CombinedResult,
  type CombinedSettings,
  type DiamondContext,
  type DiamondLayer,
  type DiamondResult,
  type FuseEngine,
  type FuseGenerateResult,
  type NamedFile,
  type PaletteProvider,
  type QolSettings,
} from '../engines/types';
import { QOL_ENUMS } from '../engines/qol/enums';
import { ipsFootprint, normalizeRanges, rangesOverlap, type ByteRanges } from '../engines/palette/ips';
import { activeDiamondMods, diamondChangesRom, diamondIsTestBuild, normalizeDiamondSettings } from './diamond/settings';
import { dsMod } from './diamond/registry';
import { MARKER_TABLE, MARKER_TABLE_LEN, restampMarkers, type PaletteMergeRecord, type RestampResult } from './diamond/markers';
import { diamondSummary } from './diamond/summary';
import { blockedWholeRanges, changedColorWords, mergeColorWords, paletteMergeStats, type PaletteMergeStats } from '../engines/palette/merge';
import { paletteCredit, paletteCreditLines, paletteMod, type PaletteMod } from '../engines/palette/registry';
import { analyzeCompatibility } from './compat';
import { FUSE_OPTIONS, normalizeFuseOptions } from './fuse/schema';
import { encodeFuseQuery, isFuseSeed } from './fuse/share';
import { describeCombinedPreset } from './presets';
import { QOL_OPTIONS } from './qol/schema';
import { QOL_FLAG_ORDER, isSomaStats, normalizeQolSettings } from './qol/settings';
import { crc32Hex, identifyRom, type RomIdentity } from './rom';
import { encodeShareUrl } from './share';
import { APP_NAME, DS_LINK_VERSION, QOL_ORIGINAL } from './version';

export interface CombinedEngines {
  fuse: FuseEngine;
  /**
   * A QolEngine (Node, tests), or one that may answer asynchronously: the browser's QoL worker, for the ROMs only the
   * pipeline itself makes (the palette merge; src/app/engines.ts). Either way the input is never changed. `source` is
   * the pipeline's own input ROM: Play as Shanoa takes the graphics bytes the patcher leaves as they are from it, also
   * when the QoL patch runs on Fuse's output or the palette-patched ROM (QolEngine.patch).
   */
  qol: { patch(rom: Bytes, settings: QolSettings, source?: Bytes): Bytes | Promise<Bytes> };
  /**
   * The DiamondSoul layer. When it is left out and a DiamondSoul mod is on, the pipeline loads src/engines/diamond
   * itself (lazily, so the page does not carry its templates).
   */
  diamond?: DiamondLayer;
  /** Needed only when `settings.palette` names a palette mod. */
  palette?: PaletteProvider;
}

export interface GenerateCombinedOptions {
  /** Page URL used for the share link in the spoiler header (default: just "?query"). */
  baseUrl?: string;
  /**
   * The preset the user picked. The spoiler names it while the settings still match it, so of two identical presets
   * (Fuse's SGLive2021 and Tournament2022) the picked one is named; otherwise the first matching preset.
   */
  presetId?: string | null;
  /**
   * `identifyRom(rom)` when the caller already has it (the page computes it when the ROM is loaded), so the 8 MiB
   * input is not hashed again on the main thread. It must be the identity of this exact `rom`; one with a different
   * size is ignored. Output bytes do not depend on it.
   */
  identity?: RomIdentity;
  /**
   * Whether DiamondSoul's test-only options may be applied: true in dev builds, false in production, where only
   * the boss gym (a practice mod) is applied. Undefined = as the settings say.
   */
  diamondTest?: boolean;
}

export type CombinedErrorCode =
  | 'QOL_WITH_RELINK'
  /** DiamondSoul mods together with relink objects (relinking moves code DiamondSoul patches at fixed addresses). */
  | 'DIAMOND_WITH_RELINK'
  /** A DiamondSoul pre-check refused the ROM (a site changed by an IPS patch, a used DiamondSoul block, ...). */
  | 'DIAMOND_PRECHECK'
  | 'BAD_SEED'
  /** A palette mod together with relink objects (relinking moves data the mod writes to fixed addresses). */
  | 'PALETTE_WITH_RELINK'
  /** A palette mod on a ROM that is not the clean USA ROM the mod's patch is made for. */
  | 'PALETTE_NEEDS_CLEAN_ROM'
  /** An unknown palette id, or no palette provider passed in `engines.palette`. */
  | 'PALETTE_UNAVAILABLE';

export class CombinedPipelineError extends Error {
  readonly code: CombinedErrorCode;
  constructor(code: CombinedErrorCode, message: string) {
    super(message);
    this.name = 'CombinedPipelineError';
    this.code = code;
  }
}

/** Fuse names its file after the seed only, whatever its input is called (fuse 6950). */
const fuseFileName = (seed: number): string => `aosrand_${seed}.gba`;
/** The QoL page names its output after its input, with "_(csqol)" before the extension (qol 13238-13241). */
const qolFileName = (name: string): string => name.replace(/(?=\.[^.]+$)/, '_(csqol)');

/**
 * The name `generateCombined` gives its output: Fuse's `aosrand_<seed>.gba`, with `_(csqol)` whenever the QoL patch
 * is applied, in either order. With QoL first (the default) the originals end with Fuse, whose file is plain
 * `aosrand_<seed>.gba`; we keep `_(csqol)` on purpose so the name shows that the QoL patch is in the ROM, and the
 * spoiler's "Output file" line gives the originals' name too. With Fuse first it is exactly the originals' name (the
 * QoL page renames Fuse's file). Only the suggested name differs, never the bytes (docs/ARCHITECTURE.md "Pipeline",
 * step 3).
 */
export function expectedOutputName(s: CombinedSettings, opts: { diamondTest?: boolean } = {}): string {
  const base = s.qol ? qolFileName(fuseFileName(s.fuse.seed)) : fuseFileName(s.fuse.seed);
  const allowTest = opts.diamondTest !== false;
  if (!diamondChangesRom(s.diamond, { allowTest })) return base;
  // the boss gym (practice) makes a test build in production too
  return diamondFileName(base, diamondIsTestBuild(s.diamond, { implementedOnly: true, allowTest }));
}

/** With DiamondSoul: "_(ds)" before the extension, and "-DSTEST" after it for a test build (docs/DIAMONDSOUL.md). */
const diamondFileName = (name: string, test: boolean): string => name.replace(/(?=\.[^.]+$)/, test ? '_(ds)-DSTEST' : '_(ds)');

/** The color words the palette merge will take (same rule as mergeColorWords), computed before it runs. */
function mergeableWords(out: Bytes, base: Bytes, source: Bytes, words: Uint32Array, skip: ByteRanges): number[] {
  const n = Math.min(out.length, base.length, source.length);
  const res: number[] = [];
  for (let k = 0; k < words.length; k++) {
    const h = words[k]!;
    if (h >= n) continue;
    const two = h + 1 < n;
    if (out[h] !== base[h] || (two && out[h + 1] !== base[h + 1])) continue;
    if (skip.length && rangesOverlap(skip, h, h + 2)) continue;
    if (source[h] === base[h] && (!two || source[h + 1] === base[h + 1])) continue;
    res.push(h);
  }
  return res;
}

/** The merge's `skip`: the IPS footprint, plus the mod's sprite sheets that cannot be taken whole. */
function mergeSkip(out: Bytes, base: Bytes, clean: Bytes, p: { ips: ByteRanges; whole: ByteRanges }): ByteRanges {
  if (!p.whole.length) return p.ips;
  const blocked = blockedWholeRanges(out, base, clean, p.whole, p.ips);
  return blocked.length ? normalizeRanges([...p.ips, ...blocked]) : p.ips;
}

const isBytes = (r: unknown): r is Bytes => r instanceof Uint8Array;

export async function generateCombined(
  rom: Bytes,
  settings: CombinedSettings,
  engines: CombinedEngines,
  opts: GenerateCombinedOptions = {},
): Promise<CombinedResult> {
  if (!isFuseSeed(settings.fuse.seed)) throw new CombinedPipelineError('BAD_SEED', `The seed must be a whole number from -2147483648 to 2147483647, got ${String(settings.fuse.seed)}.`);
  const qol = settings.qol;
  const patches = settings.patches ?? { mode: 'none' };
  if (qol && patches.mode === 'relink' && patches.objects.length > 0) {
    throw new CombinedPipelineError(
      'QOL_WITH_RELINK',
      'The QoL patch cannot be combined with relink objects: it writes to fixed addresses that relinking moves. Turn the QoL patch off or remove the relink objects.',
    );
  }
  const diamondTest = opts.diamondTest;
  const diamondMods = activeDiamondMods(settings.diamond, { allowTest: diamondTest !== false });
  if (diamondMods.length > 0 && patches.mode === 'relink' && patches.objects.length > 0) {
    throw new CombinedPipelineError(
      'DIAMOND_WITH_RELINK',
      'DiamondSoul cannot be combined with relink objects: it patches fixed addresses that relinking moves. Turn DiamondSoul off or remove the relink objects.',
    );
  }

  // The palette mod is cosmetic: it must never move or change gameplay bytes, so it refuses relinking (like QoL).
  const paletteId = settings.palette ?? 'vanilla';
  let mod: PaletteMod | null = null;
  if (paletteId !== 'vanilla') {
    mod = paletteMod(paletteId) ?? null;
    if (!mod) throw new CombinedPipelineError('PALETTE_UNAVAILABLE', `Unknown palette "${String(paletteId)}".`);
    if (patches.mode === 'relink' && patches.objects.length > 0) {
      throw new CombinedPipelineError(
        'PALETTE_WITH_RELINK',
        `The ${mod.name} palette mod cannot be combined with relink objects: relinking moves data that the mod recolors at fixed addresses. Set the palette to Vanilla or remove the relink objects.`,
      );
    }
    if (!engines.palette) throw new CombinedPipelineError('PALETTE_UNAVAILABLE', `The ${mod.name} palette mod is not available here.`);
  }

  const identity = opts.identity && opts.identity.size === rom.length ? opts.identity : identifyRom(rom);
  const warnings: string[] = [...identity.warnings];
  const fuseReq = (input: Bytes) => engines.fuse.generate({ rom: input, settings: settings.fuse, patches });

  // The mod's patch is made for the clean USA ROM: check before any work, then apply it to the clean ROM.
  // `skip`: what the merge leaves alone, the IPS footprint and (set at the merge) the sprite sheets it cannot take whole.
  let palette: { mod: PaletteMod; patched: Bytes; words: Uint32Array; ips: ByteRanges; whole: ByteRanges; skip: ByteRanges } | null = null;
  if (mod) {
    if (identity.size !== mod.sourceSize || identity.crc32 !== mod.sourceCrc32) {
      throw new CombinedPipelineError(
        'PALETTE_NEEDS_CLEAN_ROM',
        `The ${mod.name} palette mod is made for the clean Castlevania: Aria of Sorrow (USA) ROM (CRC32 ${crc32Hex(mod.sourceCrc32)}); this ROM has CRC32 ${identity.crc32Hex}. Load the clean ROM, or set the palette to Vanilla.`,
      );
    }
    const patched = await engines.palette!.patchedClean(mod.id, rom, { sourceCrc32: identity.crc32 });
    // Fuse applies the IPS patches inside its stage, where a record that writes a clean value leaves no trace: the
    // merge asks the files which bytes they write (read like Fuse's own IPS reader) and leaves those to them.
    const ips = patches.mode === 'ips' ? ipsFootprint([...patches.before, ...patches.after].map((f) => f.bytes)) : [];
    const whole = engines.palette!.wholeRanges?.(mod.id) ?? [];
    palette = { mod, patched, words: changedColorWords(rom, patched), ips, whole, skip: ips };
  }

  // Merge rule (docs/PALETTES.md): a color takes the mod's value only where the stages before the merge left it as
  // they found it and no IPS patch writes it. With Fuse first the merge sits between Fuse and QoL, so the QoL patch
  // then writes over it as on a plain Fuse ROM. With QoL first it follows Fuse, compared with QoL(clean) and taken from
  // QoL(patched clean): colors the QoL patch writes stay the QoL patch's even where it writes the clean value. A
  // compressed sprite sheet the mod rewrites is taken whole or not at all (blockedWholeRanges). Fuse's result is a
  // fresh buffer that the pipeline owns (it is also the output when nothing follows), so the merge writes into it.
  // The marker re-stamp after DiamondSoul must not count the cosmetic palette (docs/DIAMONDSOUL.md "Naming-screen
  // markers"): the words the merge takes are recorded before it runs (only when DiamondSoul may change the ROM).
  const recordMerge = diamondMods.length > 0;
  let paletteRecord: PaletteMergeRecord | null = null;
  let fuseRes: FuseGenerateResult;
  let out: Bytes;
  if (qol && settings.order === 'qol-then-fuse') {
    const qolClean = await engines.qol.patch(rom, qol, rom);
    fuseRes = await fuseReq(qolClean);
    out = fuseRes.rom;
    if (palette) {
      const source = await engines.qol.patch(palette.patched, qol, rom);
      palette.skip = mergeSkip(out, qolClean, rom, palette);
      if (recordMerge) paletteRecord = { words: mergeableWords(out, qolClean, source, palette.words, palette.skip), base: qolClean, source };
      mergeColorWords(out, qolClean, source, palette.words, palette.skip);
    }
  } else {
    fuseRes = await fuseReq(rom);
    out = fuseRes.rom;
    if (palette) {
      palette.skip = mergeSkip(out, rom, rom, palette);
      if (recordMerge) paletteRecord = { words: mergeableWords(out, rom, palette.patched, palette.words, palette.skip), base: rom, source: palette.patched };
      mergeColorWords(out, rom, palette.patched, palette.words, palette.skip);
    }
    if (qol) out = await engines.qol.patch(out, qol, rom);
  }
  // Fuse's own checksum warning repeats identifyRom's verdict (Fuse first) or is expected (QoL first).
  warnings.push(...fuseRes.warnings.filter((w) => !w.startsWith(FUSE_CHECKSUM_WARNING_PREFIX)));

  // DiamondSoul runs last, on the final ROM (docs/DIAMONDSOUL-DESIGN.md 2.1).
  let diamond: DiamondResult | null = null;
  let markers: RestampResult | null = null;
  /** Why the DiamondSoul layer did not run although the master switch is on (spoiler line). */
  let diamondSkipped: 'noMods' | 'unavailable' | null = null;
  if (settings.diamond?.enabled && diamondMods.length === 0 && !engines.diamond) {
    // master switch on, no mod to apply: nothing to load or write (the normal state right after switching it on)
    diamondSkipped = 'noMods';
    if (diamondTest === false) {
      for (const id of activeDiamondMods(settings.diamond)) {
        const def = dsMod(id)!;
        if (def.testOnly && !def.practice) warnings.push(`DiamondSoul: ${def.title} is a test-build option and was ignored here.`);
      }
    }
  } else if (settings.diamond?.enabled) {
    const layer = engines.diamond ?? (await import('../engines/diamond/index')).diamondLayer;
    if (layer) {
      const ctx: DiamondContext = {
        seed: settings.fuse.seed,
        fuse: settings.fuse,
        qol,
        order: settings.order,
        ...(identity.isCleanUsa ? { cleanRom: rom } : {}),
        ...(diamondTest !== undefined ? { test: diamondTest } : {}),
      };
      let r: DiamondResult | Bytes;
      try {
        r = layer.apply(out, settings.diamond, ctx);
      } catch (e) {
        if (e instanceof Error && e.name === 'DiamondError') throw new CombinedPipelineError('DIAMOND_PRECHECK', e.message);
        throw e;
      }
      diamond = isBytes(r) ? { rom: r, spoiler: [], warnings: [], writes: [], credits: [], testBuild: false } : r;
      out = diamond.rom;
      warnings.push(...diamond.warnings);
      // Naming-screen markers over the final ROM, so the DiamondSoul settings show in them (palette colors excluded).
      if (diamond.writes.length > 0 && normalizeDiamondSettings(settings.diamond).restampMarkers) {
        markers = restampMarkers(out, rom, paletteRecord);
        if (markers.written) {
          const start = 0x08000000 + MARKER_TABLE;
          diamond.writes = [...diamond.writes, { start, endExclusive: start + MARKER_TABLE_LEN, owner: 'markers' }].sort((a, b) => a.start - b.start);
        }
      }
    } else {
      diamondSkipped = 'unavailable';
      warnings.push('The DiamondSoul layer was requested but is not available in this build; it was skipped.');
    }
  }
  const diamondApplied = diamond !== null && diamond.writes.length > 0;

  for (const c of analyzeCompatibility(settings)) if (c.severity === 'warning') warnings.push(`Compatibility: ${c.message}`);

  // See expectedOutputName: "_(csqol)" in both orders; with QoL first the originals' name is Fuse's own.
  // With DiamondSoul "_(ds)" follows (and "-DSTEST" for a test build): no original tool makes that ROM.
  const plainName = qol ? qolFileName(fuseRes.filename) : fuseRes.filename;
  const filename = diamondApplied ? diamondFileName(plainName, diamond!.testBuild) : plainName;
  const originalsName = diamondApplied ? filename : qol && settings.order === 'qol-then-fuse' ? fuseRes.filename : filename;
  const header = spoilerHeader({
    settings,
    engines,
    identity,
    filename,
    originalsName,
    warnings,
    diamondApplied,
    diamond,
    diamondSkipped,
    markers,
    palette: palette ? { mod: palette.mod, stats: paletteMergeStats(out, rom, palette.patched, palette.words, palette.skip) } : null,
    baseUrl: opts.baseUrl ?? '',
    presetId: opts.presetId ?? null,
  });
  const spoiler = [...header, '', '---- Fuse randomizer log ----', ...fuseRes.spoiler].join('\n') + '\n';
  return { rom: out, filename, spoiler, warnings };
}

interface HeaderInput {
  settings: CombinedSettings;
  engines: CombinedEngines;
  identity: RomIdentity;
  filename: string;
  /** The name the original tools give the same ROM (differs from `filename` only with QoL first). */
  originalsName: string;
  warnings: string[];
  /** DiamondSoul wrote at least one byte. */
  diamondApplied: boolean;
  /** The DiamondSoul result (null when the layer did not run). */
  diamond: DiamondResult | null;
  /** Why the layer did not run with the master switch on: no mod to apply, or no layer in this build. */
  diamondSkipped: 'noMods' | 'unavailable' | null;
  /** The marker re-stamp after DiamondSoul (null when it did not run). */
  markers: RestampResult | null;
  /** The palette mod applied, with how many of its bytes made it into the output. */
  palette: { mod: PaletteMod; stats: PaletteMergeStats } | null;
  baseUrl: string;
  presetId: string | null;
}

const n = (v: number) => v.toLocaleString('en-US');

/** "a", "a and b", "a, b and c". */
function listWords(items: readonly string[], conj: 'and' | 'or'): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ${conj} ${items[items.length - 1]}`;
}

/**
 * The stages that ran besides the merge and can decide a byte the mod changes: the randomizer (with its Palette
 * Random shuffle when that is on), the IPS patches, the QoL patch and the DiamondSoul layer, as far as they are used.
 */
function otherStages(h: HeaderInput, fusePalette: string): string[] {
  const s = h.settings;
  const p = s.patches ?? { mode: 'none' };
  const out = [fusePalette !== 'Vanilla' ? `the randomizer (Palette Random ${fusePalette})` : 'the randomizer'];
  if (p.mode === 'ips' && p.before.length + p.after.length > 0) out.push('the IPS patches');
  if (s.qol) out.push('the QoL patch');
  if (h.diamondApplied) out.push('the DiamondSoul layer');
  return out;
}

function paletteLine(h: HeaderInput): string {
  const fusePalette = normalizeFuseOptions(h.settings.fuse.options).palette ?? 'Vanilla';
  if (!h.palette) {
    // Not "vanilla": Fuse's own Palette Random may still recolor the rooms.
    return `Palette: no palette mod${fusePalette !== 'Vanilla' ? ` (the randomizer's Palette Random, ${fusePalette}, recolors room palettes)` : ''}`;
  }
  const { mod, stats } = h.palette;
  const stages = otherStages(h, fusePalette);
  const left = stats.kept === 0 ? `none left to ${listWords(stages, 'or')}` : `${n(stats.kept)} left to ${listWords(stages, 'and')}`;
  return (
    `Palette: ${paletteCredit(mod)} (${mod.format === 'bps' ? 'BPS' : 'IPS and sprite sheet edits'} for the clean USA ROM, CRC32 ${crc32Hex(mod.sourceCrc32)} -> ${crc32Hex(mod.targetCrc32)}); ` +
    `${n(stats.applied)} of the ${n(stats.changed)} bytes it changes applied, ${left}`
  );
}

function spoilerHeader(h: HeaderInput): string[] {
  const s = h.settings;
  const lines = [
    `${APP_NAME} combined randomizer (link version dv=${DS_LINK_VERSION})`,
    `Fuse randomizer: version ${h.engines.fuse.version}, bundle sha256 ${h.engines.fuse.bundleSha256}`,
    s.qol
      ? `CopperSoul QoL: applied (reproduces the ${QOL_ORIGINAL.lastUpdate} patcher, bundle sha256 ${QOL_ORIGINAL.bundleSha256})`
      : 'CopperSoul QoL: not applied',
    `Patch order: ${!s.qol ? 'Fuse randomizer only' : s.order === 'qol-then-fuse' ? 'QoL patch, then Fuse randomizer' : 'Fuse randomizer, then QoL patch'}`,
    paletteLine(h),
    `DiamondSoul layer: ${diamondLine(h)}`,
    `Preset: ${describeCombinedPreset(s, h.presetId).label}`,
    `Seed: ${s.fuse.seed}`,
    `Fuse settings: ${fuseSummary(s.fuse.options)}`,
    `QoL settings: ${s.qol ? qolSummary(s.qol) : 'off'}`,
    ...(s.diamond?.enabled ? [`DiamondSoul settings: ${diamondSummary(s.diamond)}`] : []),
    ...(h.diamondApplied ? h.diamond!.spoiler : []),
    ...(h.diamondApplied && h.markers ? [markerLine(h.markers)] : []),
    `External patches: ${patchSummary(s)}`,
    `Share link: ${encodeShareUrl(s, h.baseUrl)}`,
    `Fuse share link: ?${encodeFuseQuery(s.fuse)}`,
    `Input ROM: CRC32 ${h.identity.crc32Hex}, Fuse checksum ${h.identity.fuseChecksumHex}, ${h.identity.size} bytes (${h.identity.isCleanUsa ? 'clean USA ROM' : 'NOT the clean USA ROM'})`,
    `Output file: ${h.filename}${h.originalsName !== h.filename ? ` (with the QoL patch first the original tools name it ${h.originalsName}; "_(csqol)" shows the QoL patch is in it)` : ''}`,
  ];
  if (h.warnings.length) lines.push('Warnings:', ...h.warnings.map((w) => `  - ${w}`));
  lines.push(
    'Credits:',
    '  - fusecv: the randomizer (Aria of Sorrow Randomizer 2 beta, https://aosrando.surge.sh/beta/)',
    '  - dacoyaqi: the CopperSoul QoL patch (https://coppersoulqol.surge.sh/)',
    ...(h.palette ? paletteCreditLines(h.palette.mod).map((l) => `  - ${l}`) : []),
    "  - abyssonym: the original Aria of Sorrow randomizer that Fuse's builds on",
    ...(h.diamondApplied ? h.diamond!.credits.map((c) => `  - ${c}`) : []),
  );
  return lines;
}

function diamondLine(h: HeaderInput): string {
  if (!h.settings.diamond?.enabled) return 'off';
  if (h.diamondApplied) return `applied${h.diamond!.testBuild ? ' (TEST BUILD - not for races)' : ''}`;
  if (h.diamond) return 'on, nothing written (no implemented mod is switched on)';
  if (h.diamondSkipped === 'noMods') return 'on, nothing written (no mod is switched on)';
  return 'on, but not available in this build';
}

function markerLine(m: RestampResult): string {
  if (!m.written) return "Naming-screen markers: not recomputed (this ROM has no Fuse marker table)";
  return `Naming-screen markers: recomputed over the final ROM (palette colors excluded)${m.changed ? '' : '; unchanged'}`;
}

/** Non-default Fuse options as key=value (Fuse's share link carries the full set). */
function fuseSummary(options: Record<string, string>): string {
  const v = normalizeFuseOptions(options);
  const changed = FUSE_OPTIONS.filter((o) => v[o.key] !== o.default).map((o) => `${o.key}=${v[o.key]}`);
  return changed.length ? changed.join(', ') : 'all defaults';
}

function qolSummary(raw: QolSettings): string {
  const s = normalizeQolSettings(raw);
  const label = (id: string) => QOL_OPTIONS.find((o) => o.id === id)?.label ?? id;
  const parts: string[] = [];
  if (s.muteBGM) parts.push(label('muteBGM'));
  if (s.character === 'shanoa') parts.push('Play as Shanoa');
  if (!isSomaStats(s.startingStats)) {
    const st = s.startingStats;
    parts.push(`Starting stats HP ${st.hp} MP ${st.mp} STR ${st.str} CON ${st.con} INT ${st.int} LCK ${st.lck}`);
  }
  for (const k of QOL_FLAG_ORDER) if (s[k]) parts.push(label(k));
  const tri = (id: 'minaHeal' | 'hammerShop') => {
    const o = QOL_OPTIONS.find((x) => x.id === id)!;
    if (s[id] !== 0) parts.push(`${o.label}: ${o.values!.find((v) => v.value === s[id])!.label}`);
  };
  tri('minaHeal');
  tri('hammerShop');
  // The enum tables are alphabetical (the order the patcher writes its ban tables in).
  const names = (kind: keyof typeof QOL_ENUMS, ids: number[]) => QOL_ENUMS[kind].filter((e) => ids.includes(e.id)).map((e) => e.name).join(', ');
  const bans: [string, keyof typeof QOL_ENUMS, number[]][] = [
    ['weapon bans', 'weapons', s.equipmentBans.weapons],
    ['armor bans', 'armor', s.equipmentBans.armor],
    ['red soul bans', 'red', s.soulBans.red],
    ['blue soul bans', 'blue', s.soulBans.blue],
    ['yellow soul bans', 'yellow', s.soulBans.yellow],
  ];
  for (const [title, kind, ids] of bans) if (ids.length) parts.push(`${title}: ${names(kind, ids)}`);
  return parts.length ? parts.join('; ') : 'all defaults (only the patch banner)';
}

function patchSummary(s: CombinedSettings): string {
  const p = s.patches;
  const names = (f: NamedFile[]) => (f.length ? f.map((x) => x.name).join(', ') : 'none');
  if (p.mode === 'ips') return `IPS before randomizing: ${names(p.before)}; IPS after randomizing: ${names(p.after)}`;
  // Fuse links the objects sorted by file name (Java String.compareTo = UTF-16 code units; the sort is stable).
  if (p.mode === 'relink') return `relink objects (in link order): ${names([...p.objects].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))}`;
  return 'none';
}
