// UI state: one reducer holding every setting the page edits, and selectors that turn it into the core's
// CombinedSettings. Pure (no DOM), so tests/ui.test.ts can drive it directly. docs/UI.md "State model".

import type { CombinedSettings, DiamondSettings, DsBoss, DsModId, DsParamValue, FuseSettings, FuseUserPatches, NamedFile, PaletteId, PatchOrder, QolSettings } from '../engines/types';
import {
  applyCombinedPreset,
  applyDiamondPreset,
  combinedPreset,
  resetDiamondMod,
  setDiamondBossParam,
  setDiamondEnabled,
  setDiamondModEnabled,
  setDiamondParam,
  setRestampMarkers,
  applyQolPreset,
  cloneQolSettings,
  defaultCombinedSettings,
  defaultQolSettings,
  fuseOption,
  isFuseSeed,
  matchCombinedPreset,
  normalizeDiamondSettings,
  presetOfDiamondLayer,
  setsDiamondLayer,
  QOL_LINK_BASE_PRESET_ID,
  normalizeFuseOptions,
  parseFuseOptionValue,
  paletteMod,
  parseShareUrl,
  resetQolStats,
  setQolCharacter,
  type ParsedShareLink,
  type QolEnumKind,
  type QolFlagKey,
  type QolPresetId,
  type QolStatKey,
} from '../core';
import { loadRelinkFiles } from '../engines/fuse/relink/load';
import { effectiveRelinkFile, removableMembers, type RelinkFile } from './relinkMembers';

/**
 * Dev builds show and read DiamondSoul's test-only options (the boss gym, test variants, `dsdbg` in links);
 * production builds never do (docs/DIAMONDSOUL.md "Test builds").
 */
export const DIAMOND_TEST_UI: boolean = import.meta.env?.DEV === true;

export type PatchFormat = 'ips' | 'relink';
export type PatchSlot = 'before' | 'after' | 'relink';

/** Present while the page is locked by the link it was opened with (Fuse locks on any `seed=`). */
export interface LockInfo {
  /** The link's `v=` (Fuse page version), null when missing. */
  linkVersion: string | null;
  /** Fuse would show its "share link version mismatch" warning. */
  versionMismatch: boolean;
}

export interface Notice {
  tone: 'info' | 'warning';
  text: string;
}

export interface AppState {
  fuse: FuseSettings;
  qolEnabled: boolean;
  /** QoL settings; kept while the patch is switched off so switching it back on restores them. */
  qol: QolSettings;
  order: PatchOrder;
  diamond: DiamondSettings | null;
  /** The palette mod (cosmetic; part of the link as `pal=`, locked with the other settings). */
  palette: PaletteId;
  /**
   * The user's own copy of the palette patch (.bps), already validated (validatePalettePatch). Only a mod with an
   * originalFileName takes it (App passes it on only then). Used instead of the
   * bundled file; needed in a public build without it. Like patch files it is not in the link, and it stays usable
   * on a locked page.
   */
  paletteFile: NamedFile | null;
  patchFormat: PatchFormat;
  ipsBefore: NamedFile[];
  ipsAfter: NamedFile[];
  /**
   * Upload order (Fuse sorts by name when it applies them; the UI shows them sorted). Each file keeps the archive
   * members the user removed (Fuse's per-member X); the engine gets the archive without them (patchesOf).
   */
  relinkObjects: RelinkFile[];
  lock: LockInfo | null;
  /** Messages about the link the page was opened with. */
  linkNotices: Notice[];
  /** Why the last relink upload was not added (see addPatchFiles), until the next patch change or dismissal. */
  patchNotice: Notice | null;
  /**
   * The preset last picked from the list. matchCombinedPreset prefers it while the settings still match it, so of
   * two identical presets (SGLive2021 / Tournament2022) the picked one is shown and named in the spoiler. Edits keep
   * it (it simply stops matching); loading settings or a link clears it.
   */
  presetId: string | null;
}

type QolBoolKey = QolFlagKey | 'muteBGM';

export type Action =
  | { type: 'applyPreset'; id: string }
  | { type: 'setSeed'; seed: number }
  | { type: 'setFuseOption'; key: string; value: string }
  | { type: 'setQolEnabled'; enabled: boolean }
  | { type: 'setQolFlag'; key: QolBoolKey; value: boolean }
  | { type: 'setQolTri'; key: 'minaHeal' | 'hammerShop'; value: 0 | 1 | 2 }
  | { type: 'setCharacter'; character: QolSettings['character'] }
  | { type: 'setStat'; stat: QolStatKey; value: number }
  | { type: 'resetStats' }
  | { type: 'setBan'; kind: QolEnumKind; id: number; banned: boolean }
  | { type: 'clearBans'; kind: QolEnumKind }
  | { type: 'applyQolPreset'; id: QolPresetId }
  | { type: 'resetQol' }
  | { type: 'setOrder'; order: PatchOrder }
  | { type: 'setDiamond'; diamond: DiamondSettings | null }
  /** DiamondSoul card (src/app/components/DiamondCard.tsx): master switch, presets, per-mod switches and parameters. */
  | { type: 'setDiamondEnabled'; enabled: boolean }
  | { type: 'applyDiamondPreset'; id: string }
  | { type: 'setDiamondMod'; id: DsModId; enabled: boolean }
  | { type: 'setDiamondParam'; id: DsModId; param: string; value: DsParamValue }
  | { type: 'setDiamondBossParam'; id: DsModId; param: string; boss: DsBoss; value: string }
  | { type: 'resetDiamondMod'; id: DsModId }
  | { type: 'setDiamondRestamp'; on: boolean }
  | { type: 'setPalette'; palette: PaletteId }
  | { type: 'setPaletteFile'; file: NamedFile | null }
  | { type: 'setPatchFormat'; format: PatchFormat }
  | { type: 'addPatchFiles'; slot: PatchSlot; files: NamedFile[] }
  | { type: 'removePatchFile'; slot: PatchSlot; index: number }
  /** Remove (or restore) a removable member of the relink archive at `index` in relinkObjects. */
  | { type: 'setRelinkMemberRemoved'; index: number; member: number; removed: boolean }
  | { type: 'loadSettings'; settings: CombinedSettings }
  | { type: 'applyLink'; link: ParsedShareLink; source: 'page' | 'import' }
  | { type: 'unlock' }
  | { type: 'dismissLinkNotices' }
  | { type: 'dismissPatchNotice' };

/** Actions that still work on a locked page: Fuse keeps its Patches view usable there (§5.3). */
const ALLOWED_WHILE_LOCKED = new Set<Action['type']>([
  'setPatchFormat',
  'addPatchFiles',
  'removePatchFile',
  'setRelinkMemberRemoved',
  'setPaletteFile',
  'unlock',
  'dismissLinkNotices',
  'dismissPatchNotice',
]);

const BAN_GROUP: Record<QolEnumKind, 'equipmentBans' | 'soulBans'> = {
  weapons: 'equipmentBans',
  armor: 'equipmentBans',
  red: 'soulBans',
  blue: 'soulBans',
  yellow: 'soulBans',
};

/**
 * The page's state on opening: the default preset, then the page's link if any. `startSeed` is the seed it opens at
 * unless the link has `seed=` (which also locks the page): the App rolls one like Roll (since 2026-11-08, so a page
 * that is never rolled is not seed 0 for everyone); 0, Fuse's initial seed, by default (tests).
 */
export function initialState(search = '', storedMuteBGM = false, startSeed = 0): AppState {
  const d = defaultCombinedSettings();
  let s: AppState = {
    fuse: { ...d.fuse, seed: startSeed },
    qolEnabled: d.qol !== null,
    qol: { ...(d.qol ?? defaultQolSettings()), muteBGM: storedMuteBGM },
    order: d.order,
    diamond: d.diamond,
    palette: d.palette ?? 'vanilla',
    paletteFile: null,
    patchFormat: 'ips',
    ipsBefore: [],
    ipsAfter: [],
    relinkObjects: [],
    lock: null,
    linkNotices: [],
    patchNotice: null,
    presetId: null,
  };
  if (search && search !== '?') {
    const link = parseShareUrl(search, { allowDiamondTest: DIAMOND_TEST_UI });
    if (link.kind !== 'empty') s = appReducer(s, { type: 'applyLink', link, source: 'page' });
    // a link without seed= (a plain QoL link, a hand-made one) has no seed of its own: the page keeps the one it opened with
    if (!link.fuse.locked) s = { ...s, fuse: { ...s.fuse, seed: startSeed } };
  }
  return s;
}

export function patchesOf(s: AppState): FuseUserPatches {
  if (s.patchFormat === 'ips' && s.ipsBefore.length + s.ipsAfter.length > 0) return { mode: 'ips', before: s.ipsBefore, after: s.ipsAfter };
  if (s.patchFormat === 'relink' && s.relinkObjects.length > 0) return { mode: 'relink', objects: s.relinkObjects.map(effectiveRelinkFile) };
  return { mode: 'none' };
}

export function patchFileCount(s: AppState): number {
  return s.ipsBefore.length + s.ipsAfter.length + s.relinkObjects.length;
}

/** What the pipeline, the share link and the compatibility checks see. */
export function toCombined(s: AppState): CombinedSettings {
  return {
    fuse: { seed: s.fuse.seed, options: { ...s.fuse.options } },
    qol: s.qolEnabled ? cloneQolSettings(s.qol) : null,
    order: s.order,
    patches: patchesOf(s),
    diamond: s.diamond ? { ...s.diamond } : null,
    // Vanilla is left out, so settings without a palette mod look exactly as before the option existed.
    ...(s.palette !== 'vanilla' ? { palette: s.palette } : {}),
  };
}

/**
 * Notices explaining what a link changed (shown after page load or after "Import link"). `before` is what the page
 * had before the link: a plain Fuse link turns the DiamondSoul mods and a chosen palette mod off, which is then said too.
 */
export function linkNoticesFor(link: ParsedShareLink, source: 'page' | 'import', before: { palette?: PaletteId; diamond?: boolean } = {}): Notice[] {
  const out: Notice[] = [];
  if (link.kind === 'empty') {
    out.push({ tone: 'warning', text: 'No settings were found in that link.' });
    return out;
  }
  // Fuse reads a missing seed= as seed 0, and so does the combined parser; on opening, the page keeps its rolled seed instead.
  const noSeed = !link.fuse.locked && (link.kind === 'fuse' || link.kind === 'combined');
  if (link.kind === 'fuse') {
    const mod = paletteMod(before.palette);
    const off = ['the QoL patch', ...(before.diamond ? ['the DiamondSoul mods'] : []), ...(mod ? [`the ${mod.name} palette mod`] : [])];
    const offText = off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off[off.length - 1]} were` : `${off[0]} was`;
    out.push({
      tone: 'info',
      text:
        `Plain Fuse randomizer link: ${noSeed ? 'the randomizer options were loaded' : 'the seed and randomizer options were loaded'} and ` +
        `${offText} switched off${mod ? ' (the palette is Vanilla now)' : ''}, so the ROM matches what Fuse alone makes. ` +
        `Your QoL choices are kept if you switch it back on` +
        (mod ? `; choose ${mod.name} in the Palette section again to recolor the ROM.` : '.'),
    });
  } else if (link.kind === 'qol') {
    out.push({
      tone: 'info',
      text:
        source === 'page'
          ? 'Plain CopperSoul QoL link: only the QoL settings were loaded; the randomizer settings start at CopperSoul 2026, without DiamondSoul mods or a palette mod.'
          : 'Plain CopperSoul QoL link: only the QoL settings were loaded; the randomizer settings were left as they were.',
    });
  }
  if (noSeed) {
    out.push({
      tone: 'warning',
      text:
        source === 'page'
          ? `The link has no seed, so the page rolled a new one, as it does whenever it opens without a link seed${link.kind === 'fuse' ? ' (Fuse’s page would use seed 0)' : ''}.`
          : `The link has no seed, so the seed is now 0${link.kind === 'fuse' ? ' (Fuse’s page does the same with such a link)' : ''}.`,
    });
  }
  for (const w of link.warnings) out.push({ tone: 'warning', text: w });
  return out;
}

function sameFiles(objects: readonly NamedFile[], cur: FuseUserPatches): boolean {
  return cur.mode === 'relink' && cur.objects.length === objects.length && cur.objects.every((f, i) => f === objects[i]);
}

/** The boss gym alone (the layer otherwise off), or null when the gym is off: it stays on whichever preset is picked. */
function gymOnly(d: DiamondSettings | null): DiamondSettings | null {
  const gym = normalizeDiamondSettings(d).mods.gym;
  return gym.enabled ? { enabled: true, mods: { gym } } : null;
}

function withQol(s: AppState, qol: QolSettings): AppState {
  return { ...s, qol };
}

function patchList(s: AppState, slot: PatchSlot): NamedFile[] {
  return slot === 'before' ? s.ipsBefore : slot === 'after' ? s.ipsAfter : s.relinkObjects;
}

function setPatchList(s: AppState, slot: PatchSlot, files: NamedFile[]): AppState {
  if (slot === 'before') return { ...s, ipsBefore: files };
  if (slot === 'after') return { ...s, ipsAfter: files };
  return { ...s, relinkObjects: files };
}

function applyLinkTo(s: AppState, link: ParsedShareLink, source: 'page' | 'import'): AppState {
  let next: AppState = s;
  const ls = link.settings;
  if (link.kind === 'combined') {
    next = {
      ...s,
      fuse: { seed: ls.fuse.seed, options: normalizeFuseOptions(ls.fuse.options) },
      qolEnabled: ls.qol !== null,
      qol: ls.qol ? cloneQolSettings(ls.qol) : s.qol,
      order: ls.order,
      diamond: ls.diamond,
      palette: ls.palette ?? 'vanilla',
    };
  } else if (link.kind === 'fuse') {
    // A plain Fuse link: the ROM must match what Fuse alone makes, so the QoL patch and the palette mod go off.
    next = { ...s, fuse: { seed: ls.fuse.seed, options: normalizeFuseOptions(ls.fuse.options) }, qolEnabled: false, diamond: null, palette: 'vanilla' };
  } else if (link.kind === 'qol') {
    // The QoL page keeps Mute BGM in localStorage, not in its link, so ours stays as it is. On page load the rest
    // starts where such a link always started, CopperSoul 2026 without our layers, not at the DiamondSoul default.
    const base = source === 'page' ? applyCombinedPreset(QOL_LINK_BASE_PRESET_ID) : null;
    next = {
      ...s,
      ...(base ? { fuse: base.fuse, order: base.order, diamond: null, palette: 'vanilla' as PaletteId } : {}),
      qolEnabled: true,
      qol: { ...cloneQolSettings(link.qol.settings), muteBGM: s.qol.muteBGM },
    };
  }
  const notices = linkNoticesFor(link, source, { palette: s.palette, diamond: s.diamond !== null });
  if (source === 'page') {
    next = {
      ...next,
      linkNotices: notices,
      lock: link.fuse.locked ? { linkVersion: link.fuse.version, versionMismatch: link.fuse.versionMismatch } : null,
    };
  }
  return next;
}

export function appReducer(s: AppState, a: Action): AppState {
  if (s.lock && !ALLOWED_WHILE_LOCKED.has(a.type)) return s;
  switch (a.type) {
    case 'applyPreset': {
      // Base carries the QoL draft even while QoL is off, so Mute BGM is kept either way.
      const p = applyCombinedPreset(a.id, { ...toCombined(s), qol: s.qol });
      const preset = combinedPreset(a.id);
      // Leaving a preset with its own DiamondSoul layer (DiamondSoul, the page's default, or DVD Coppersoul): the layer
      // and that preset's palette go with it while they are still exactly the preset's, so "CopperSoul 2026" means
      // CopperSoul 2026. A layer the user changed is kept.
      const layerOf = presetOfDiamondLayer(s.diamond);
      const left = preset && !setsDiamondLayer(preset) ? layerOf : null;
      // the palette a preset gave goes when a preset without one (a Fuse-only preset) replaces it, while it is still
      // that preset's: the preset the settings match, or the one whose untouched DiamondSoul layer they carry
      const gave = [matchCombinedPreset(toCombined(s), s.presetId), layerOf];
      const dropPalette = gave.some((q) => q?.palette !== undefined && q.id !== preset?.id && s.palette === q.palette);
      return {
        ...s,
        fuse: p.fuse,
        qolEnabled: p.qol !== null,
        // A preset without QoL also resets the (hidden) QoL choices; Mute BGM survives like in both originals.
        qol: p.qol ?? { ...defaultQolSettings(), muteBGM: s.qol.muteBGM },
        order: p.order,
        // a preset with its own layer sets the DiamondSoul settings (gym kept); every other preset keeps them, unless they are
        // still exactly such a preset's
        diamond: preset && setsDiamondLayer(preset) ? p.diamond : left ? gymOnly(s.diamond) : s.diamond,
        // a preset that sets the palette (every soul preset: Symphony of the Colors (Masked Dedede’s version)) changes it;
        // a Fuse-only preset keeps it unless it is still the replaced preset's
        palette: preset?.palette ?? (dropPalette ? 'vanilla' : s.palette),
        presetId: a.id,
      };
    }
    case 'setSeed':
      return isFuseSeed(a.seed) ? { ...s, fuse: { ...s.fuse, seed: a.seed } } : s;
    case 'setFuseOption': {
      const def = fuseOption(a.key);
      if (!def) return s;
      return { ...s, fuse: { ...s.fuse, options: { ...s.fuse.options, [a.key]: parseFuseOptionValue(def, a.value) } } };
    }
    case 'setQolEnabled':
      return { ...s, qolEnabled: a.enabled };
    case 'setQolFlag':
      return withQol(s, { ...cloneQolSettings(s.qol), [a.key]: a.value });
    case 'setQolTri':
      return withQol(s, { ...cloneQolSettings(s.qol), [a.key]: a.value });
    case 'setCharacter':
      return withQol(s, setQolCharacter(s.qol, a.character));
    case 'setStat': {
      const q = cloneQolSettings(s.qol);
      q.startingStats[a.stat] = a.value;
      return withQol(s, q);
    }
    case 'resetStats':
      return withQol(s, resetQolStats(s.qol));
    case 'setBan': {
      const q = cloneQolSettings(s.qol);
      const group = q[BAN_GROUP[a.kind]] as Record<string, number[]>;
      const cur = group[a.kind]!.filter((id) => id !== a.id);
      group[a.kind] = a.banned ? [...cur, a.id].sort((x, y) => x - y) : cur;
      return withQol(s, q);
    }
    case 'clearBans': {
      const q = cloneQolSettings(s.qol);
      (q[BAN_GROUP[a.kind]] as Record<string, number[]>)[a.kind] = [];
      return withQol(s, q);
    }
    case 'applyQolPreset':
      return withQol(s, applyQolPreset(a.id, s.qol));
    case 'resetQol':
      return withQol(s, { ...defaultQolSettings(), muteBGM: s.qol.muteBGM });
    case 'setOrder':
      return { ...s, order: a.order };
    case 'setDiamond':
      return { ...s, diamond: a.diamond };
    case 'setDiamondEnabled':
      return { ...s, diamond: setDiamondEnabled(s.diamond, a.enabled) };
    case 'applyDiamondPreset':
      return { ...s, diamond: applyDiamondPreset(a.id, s.diamond) };
    case 'setDiamondMod':
      return { ...s, diamond: setDiamondModEnabled(s.diamond, a.id, a.enabled) };
    case 'setDiamondParam':
      return { ...s, diamond: setDiamondParam(s.diamond, a.id, a.param, a.value) };
    case 'setDiamondBossParam':
      return { ...s, diamond: setDiamondBossParam(s.diamond, a.id, a.param, a.boss, a.value) };
    case 'resetDiamondMod':
      return { ...s, diamond: resetDiamondMod(s.diamond, a.id) };
    case 'setDiamondRestamp':
      return { ...s, diamond: setRestampMarkers(s.diamond, a.on) };
    case 'setPalette':
      return { ...s, palette: a.palette };
    case 'setPaletteFile':
      return { ...s, paletteFile: a.file };
    case 'setPatchFormat':
      // Like Fuse, the format can only change while no file is listed.
      return patchFileCount(s) > 0 ? s : { ...s, patchFormat: a.format, patchNotice: null };
    case 'addPatchFiles': {
      if (a.files.length === 0) return s;
      const format: PatchFormat = a.slot === 'relink' ? 'relink' : 'ips';
      if (patchFileCount(s) > 0 && s.patchFormat !== format) return s;
      if (a.slot === 'relink') {
        // Each drop / file selection is one upload on Fuse's page: a file that makes its reader throw (not an ELF
        // or tar format error) ends that upload's FileReader chain, so none of its files is listed, silently, while
        // earlier uploads stay. Refusing such an upload here keeps the listed files equal to the page's list, and
        // relinking them as one batch equals the page (tests/relink-uploads.test.ts).
        const lost = loadRelinkFiles(a.files).lost[0];
        if (lost) return { ...s, patchNotice: { tone: 'warning', text: lostUploadText(lost.file, lost.error.javaClass, a.files.length) } };
      }
      return { ...setPatchList(s, a.slot, [...patchList(s, a.slot), ...a.files]), patchFormat: format, patchNotice: null };
    }
    case 'removePatchFile':
      return { ...setPatchList(s, a.slot, patchList(s, a.slot).filter((_, i) => i !== a.index)), patchNotice: null };
    case 'setRelinkMemberRemoved': {
      const file = s.relinkObjects[a.index];
      // Only members Fuse's page offers an X for (the object carries `removable`).
      if (!file || !removableMembers(file).some((m) => m.index === a.member)) return s;
      const cur = (file.removedMembers ?? []).filter((m) => m !== a.member);
      const removedMembers = a.removed ? [...cur, a.member].sort((x, y) => x - y) : cur;
      const next: RelinkFile = { name: file.name, bytes: file.bytes, ...(removedMembers.length ? { removedMembers } : {}) };
      return { ...s, relinkObjects: s.relinkObjects.map((f, i) => (i === a.index ? next : f)) };
    }
    case 'loadSettings': {
      const c = a.settings;
      const p = c.patches;
      return {
        ...s,
        fuse: { seed: c.fuse.seed, options: normalizeFuseOptions(c.fuse.options) },
        qolEnabled: c.qol !== null,
        qol: c.qol ? cloneQolSettings(c.qol) : s.qol,
        order: c.order,
        diamond: c.diamond,
        palette: c.palette ?? 'vanilla',
        ipsBefore: p.mode === 'ips' ? [...p.before] : [],
        ipsAfter: p.mode === 'ips' ? [...p.after] : [],
        // A fix that keeps the current relink files hands back the same (effective) objects: keep the user's files
        // and their removed members instead of the derived archives.
        relinkObjects: p.mode === 'relink' ? (sameFiles(p.objects, patchesOf(s)) ? s.relinkObjects : [...p.objects]) : [],
        patchFormat: p.mode === 'none' ? s.patchFormat : p.mode,
        presetId: null,
      };
    }
    case 'applyLink':
      return { ...applyLinkTo(s, a.link, a.source), presetId: null };
    case 'unlock':
      return { ...s, lock: null };
    case 'dismissLinkNotices':
      return { ...s, linkNotices: [] };
    case 'dismissPatchNotice':
      return s.patchNotice ? { ...s, patchNotice: null } : s;
  }
}

/** The notice for a relink upload that Fuse's page would drop (CV-1). */
export function lostUploadText(file: string, javaClass: string, files: number): string {
  return files > 1
    ? `Upload not added: “${file}” makes the original page’s reader fail (${javaClass}), and the page drops the whole upload (${files} files) silently. Add the other files again without it.`
    : `Upload not added: “${file}” makes the original page’s reader fail (${javaClass}); the page drops the whole upload silently.`;
}
