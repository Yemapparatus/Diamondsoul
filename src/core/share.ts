// Combined share links (docs/SHARE-LINKS.md): Fuse's exact query, then the QoL patcher's exact parameters,
// then our own parameters. Each original reads its part of our link unchanged and ignores the rest.

import type { CombinedSettings, PaletteId, PatchOrder } from '../engines/types';
import { PALETTES, paletteMod } from '../engines/palette/registry';
import { FUSE_OPTION_KEYS, FUSE_VERSION, defaultFuseOptions } from './fuse/schema';
import { encodeFuseQuery, parseFuseQuery, type ParsedFuseQuery } from './fuse/share';
import { QOL_QUERY_KEYS, encodeQolQuery, parseQolQuery, type ParsedQolQuery } from './qol/share';
import { cloneQolSettings } from './qol/settings';
import { decodeDiamondLink, encodeDiamondLink } from './diamond/codec';
import { DS_LINK_COMPATIBLE, DS_LINK_VERSION } from './version';
import { DEFAULT_PATCH_ORDER } from './presets';

/** Keys of Fuse's share link: seed, v and the 41 option keys. */
export const FUSE_QUERY_KEYS: readonly string[] = ['seed', 'v', ...FUSE_OPTION_KEYS];
export { QOL_QUERY_KEYS };
/**
 * Our own keys: QoL on/off, Mute BGM, patch order, DiamondSoul layer, palette mod, external-patch hint, link version,
 * DiamondSoul mods (`dso`) and DiamondSoul test-build options (`dsdbg`: dev builds read all of it, production builds
 * only the boss gym, offered for practice).
 * `pal` is not Fuse's `palette` (its room-palette shuffle): `pal=soc` = JonataGuitar's Symphony of the Colors v1.0,
 * `pal=soa` = Symphony of the Colors (Masked Dedede’s version), based on v1.0.
 */
export const DS_QUERY_KEYS = ['q', 'mute', 'order', 'ds', 'pal', 'xp', 'dv', 'dso', 'dsdbg'] as const;

/**
 * `order` is always written, whatever the default (since 2026-10-20 the QoL patch first, DEFAULT_PATCH_ORDER), so a
 * link says its order explicitly and no link changes meaning when the default changes. A link without the key (only
 * a hand-made one: every link this tool wrote has it, an old Fuse-first link says order=fq) gets the default patch
 * order, QoL first, like a plain Fuse link that gets the QoL patch on the page (the user's "QoL first as default for
 * patching", 2026-10-20; read as Fuse first before the round-2 review).
 */
const ORDER_CODE: Record<PatchOrder, string> = { 'fuse-then-qol': 'fq', 'qol-then-fuse': 'qf' };
/** The order of a link without `order` (and of an unknown value, with a warning): the default, QoL first. */
const ORDER_WITHOUT_KEY: PatchOrder = DEFAULT_PATCH_ORDER;
const ORDER_TEXT: Record<PatchOrder, string> = { 'fuse-then-qol': 'Fuse first', 'qol-then-fuse': 'the QoL patch first' };

/**
 * Query string (no "?") of our permalink. The Fuse part is byte-identical to Fuse's own share link and the
 * QoL part to the QoL patcher's; external patch files cannot be encoded (only flagged with `xp`).
 */
export function encodeShareQuery(s: CombinedSettings): string {
  const parts = [encodeFuseQuery(s.fuse)];
  if (s.qol) {
    const q = encodeQolQuery(s.qol);
    if (q) parts.push(q);
  }
  parts.push(`q=${s.qol ? 1 : 0}`);
  if (s.qol?.muteBGM) parts.push('mute=1');
  parts.push(`order=${ORDER_CODE[s.order]}`);
  if (s.diamond?.enabled) parts.push('ds=1');
  const dsLink = encodeDiamondLink(s.diamond);
  if (dsLink.dso) parts.push(`dso=${dsLink.dso}`);
  if (dsLink.dsdbg) parts.push(`dsdbg=${dsLink.dsdbg}`);
  const mod = s.palette && s.palette !== 'vanilla' ? paletteMod(s.palette) : undefined;
  if (mod) parts.push(`pal=${mod.shareCode}`);
  const p = s.patches ?? { mode: 'none' };
  if ((p.mode === 'ips' && p.before.length + p.after.length > 0) || (p.mode === 'relink' && p.objects.length > 0)) parts.push(`xp=${p.mode}`);
  parts.push(`dv=${DS_LINK_VERSION}`);
  return parts.join('&');
}

/** `baseUrl` up to its first "?" (or nothing) + "?" + encodeShareQuery. */
export function encodeShareUrl(s: CombinedSettings, baseUrl = ''): string {
  const i = baseUrl.indexOf('?');
  return `${i >= 0 ? baseUrl.slice(0, i) : baseUrl}?${encodeShareQuery(s)}`;
}

export type ShareLinkKind = 'combined' | 'fuse' | 'qol' | 'empty';

export interface ParsedShareLink {
  /** combined = our link (or one carrying both tools' keys); fuse / qol = a link of one original; empty = no known key. */
  kind: ShareLinkKind;
  /**
   * Ready-to-use settings. Parts the link does not describe are at the originals' defaults (Fuse defaults with
   * seed 0; QoL off for plain Fuse links). For kind "empty" these are plain defaults, not a preset.
   */
  settings: CombinedSettings;
  /** Fuse's own reading of the link (lock state and version check included). */
  fuse: ParsedFuseQuery;
  /** The QoL patcher's own reading of the link. */
  qol: ParsedQolQuery;
  qolEnabled: boolean;
  /** Our `dv` value, null when absent. */
  linkVersion: string | null;
  /** The link was made with external patches (not contained in it). */
  externalPatches: 'ips' | 'relink' | null;
  warnings: string[];
}

/**
 * `location.search` of a pasted link as a browser would produce it (WHATWG URL parsing percent-encodes spaces,
 * quotes and non-ASCII characters; the fragment is dropped). Accepts full URLs, "?query" and bare queries.
 */
export function shareSearchOf(input: string): string {
  const s = input.trim();
  let url: URL | null = null;
  try {
    url = new URL(s);
  } catch {
    url = null;
  }
  if (!url) url = new URL(s.includes('?') || s.startsWith('#') ? s : '?' + s, 'https://share.invalid/');
  return url.search;
}

export interface ParseShareOptions {
  /** Dev build: read the DiamondSoul test-build options (`dsdbg`); otherwise they are ignored with a warning. */
  allowDiamondTest?: boolean;
}

/**
 * Parses our links, plain Fuse links and plain QoL links. Each part is read by a faithful port of the original
 * parser, quirks included (docs/SHARE-LINKS.md).
 */
export function parseShareUrl(input: string, opts: ParseShareOptions = {}): ParsedShareLink {
  const search = shareSearchOf(input);
  const fuse = parseFuseQuery(search);
  const qol = parseQolQuery(search);
  const own = new URLSearchParams(search);
  const warnings: string[] = [];
  const hasOwn = DS_QUERY_KEYS.some((k) => own.has(k));

  const kind: ShareLinkKind =
    hasOwn || (fuse.hasFuseKeys && qol.hasQolKeys) ? 'combined' : fuse.hasFuseKeys ? 'fuse' : qol.hasQolKeys ? 'qol' : 'empty';

  const q = own.get('q');
  const mute = own.get('mute') === '1';
  let qolEnabled: boolean;
  if (kind === 'combined') qolEnabled = q === '1' ? true : q === '0' ? false : qol.hasQolKeys || mute;
  else qolEnabled = kind === 'qol';
  if (q === '0' && qol.hasQolKeys) warnings.push('The link turns the QoL patch off (q=0) but also carries QoL settings; they are ignored.');
  if (q !== null && q !== '0' && q !== '1') warnings.push(`Unknown q=${q}; expected 1 (QoL on) or 0 (QoL off).`);

  const orderRaw = own.get('order');
  let order: PatchOrder = ORDER_WITHOUT_KEY;
  if (orderRaw === 'qf') order = 'qol-then-fuse';
  else if (orderRaw === 'fq') order = 'fuse-then-qol';
  else if (orderRaw !== null) warnings.push(`Unknown order=${orderRaw}; using ${ORDER_TEXT[ORDER_WITHOUT_KEY]}.`);

  // pal: absent = vanilla; an unknown value falls back to vanilla with a warning (the link may come from a newer tool).
  const palRaw = own.get('pal');
  let palette: PaletteId | undefined;
  if (palRaw !== null) {
    const mod = PALETTES.find((p) => p.shareCode === palRaw);
    if (mod) palette = mod.id;
    else warnings.push(`Unknown pal=${palRaw}; the vanilla palette is used.`);
  }

  const xp = own.get('xp');
  const externalPatches = xp === 'ips' || xp === 'relink' ? xp : null;
  if (externalPatches) warnings.push(`This link was made with external ${externalPatches === 'ips' ? 'IPS patches' : 'relink objects'}, which a link cannot carry; add the same files to get the same ROM.`);

  const linkVersion = own.get('dv');
  const sameOutput = linkVersion !== null && (DS_LINK_COMPATIBLE[linkVersion]?.every((k) => own.get(k) === null) ?? false);
  if (linkVersion !== null && linkVersion !== DS_LINK_VERSION && !sameOutput) {
    warnings.push(`The link was made by a different version of this tool (dv=${linkVersion}, this is dv=${DS_LINK_VERSION}); the ROM may differ.`);
  }
  if (fuse.versionMismatch && kind !== 'qol') {
    warnings.push(`The link was made with Fuse version ${fuse.version ?? '(none)'}; this tool runs Fuse ${FUSE_VERSION}, so the ROM may differ.`);
  }
  for (const e of qol.errors) warnings.push(`QoL link: ${e}; that setting stays at its default.`);
  const ds = decodeDiamondLink({ ds: own.get('ds'), dso: own.get('dso'), dsdbg: own.get('dsdbg') }, { allowTest: opts.allowDiamondTest === true });
  warnings.push(...ds.warnings);

  const qolSettings = qolEnabled ? { ...cloneQolSettings(qol.settings), muteBGM: mute } : null;
  const settings: CombinedSettings = {
    fuse: kind === 'qol' || kind === 'empty' ? { seed: 0, options: defaultFuseOptions() } : { seed: fuse.seed, options: { ...fuse.options } },
    qol: qolSettings,
    order,
    patches: { mode: 'none' },
    diamond: ds.settings,
    ...(palette ? { palette } : {}),
  };
  return { kind, settings, fuse, qol, qolEnabled, linkVersion, externalPatches, warnings };
}
