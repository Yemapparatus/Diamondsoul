// Known interactions between Fuse settings, the QoL patch, the patch order, external patches, the palette mod and
// the DiamondSoul layer (docs/ARCHITECTURE.md "Compatibility warnings", docs/re/combo-order.md §2-§8,
// docs/re/qol-engine.md §3.4/§5, docs/PALETTES.md, docs/DIAMONDSOUL.md).

import type { CombinedSettings } from '../engines/types';
import { paletteArtists, paletteMod } from '../engines/palette/registry';
import { normalizeFuseOptions } from './fuse/schema';
import { COMBINED_PRESETS, matchingCombinedPresets } from './presets';
import { cloneQolSettings } from './qol/settings';
import { analyzeDiamondCompatibility } from './diamond/compat';
import { cloneDiamondSettings } from './diamond/settings';

export type CompatSeverity = 'error' | 'warning' | 'info';

export interface CompatFix {
  readonly label: string;
  /** The complete settings after applying the fix. */
  readonly settings: CombinedSettings;
}

export interface CompatWarning {
  readonly id: string;
  /** error = generation is refused; warning = the output has a known flaw; info = good to know. */
  readonly severity: CompatSeverity;
  readonly message: string;
  /** Suggested fix in words (also when no automatic fix applies). */
  readonly suggestion: string;
  readonly fixes: readonly CompatFix[];
}

function clone(s: CombinedSettings): CombinedSettings {
  return {
    fuse: { seed: s.fuse.seed, options: { ...s.fuse.options } },
    qol: s.qol ? cloneQolSettings(s.qol) : null,
    order: s.order,
    patches: s.patches,
    diamond: s.diamond ? cloneDiamondSettings(s.diamond) : null,
    ...(s.palette !== undefined ? { palette: s.palette } : {}),
  };
}

const withOrder = (s: CombinedSettings, order: CombinedSettings['order']): CombinedSettings => ({ ...clone(s), order });
const withFuse = (s: CombinedSettings, key: string, value: string): CombinedSettings => {
  const c = clone(s);
  c.fuse.options = { ...normalizeFuseOptions(c.fuse.options), [key]: value };
  return c;
};

function hasRelinkObjects(s: CombinedSettings): boolean {
  const p = s.patches ?? { mode: 'none' };
  return p.mode === 'relink' && p.objects.length > 0;
}
function hasIps(s: CombinedSettings): boolean {
  const p = s.patches ?? { mode: 'none' };
  return p.mode === 'ips' && p.before.length + p.after.length > 0;
}

/**
 * Which order the presets use, for advice that suggests changing the order: names the preset whose options are in
 * use (in either order), else speaks of every preset. All presets put the QoL patch first (DEFAULT_PATCH_ORDER, the
 * user's choice of 2026-10-20; the QoL page's own help says either order works, docs/re/combo-order.md §10-§11).
 */
function presetOrderNote(s: CombinedSettings): string {
  const p = matchingCombinedPresets(s, { ignoreOrder: true })[0];
  const order = (o: CombinedSettings['order']) => (o === 'fuse-then-qol' ? 'Fuse first' : 'the QoL patch first');
  if (p) return `the ${p.label} preset applies ${order(p.order)}`;
  const all = (o: CombinedSettings['order']) => COMBINED_PRESETS.every((x) => x.order === o);
  return all('qol-then-fuse') ? 'every preset here applies the QoL patch first' : all('fuse-then-qol') ? 'every preset here applies Fuse first' : 'the presets here differ in order';
}

export function analyzeCompatibility(s: CombinedSettings): CompatWarning[] {
  const out: CompatWarning[] = [];
  const fuse = normalizeFuseOptions(s.fuse.options);
  const qol = s.qol;

  if (qol && hasRelinkObjects(s)) {
    const noQol = { ...clone(s), qol: null };
    const noRelink = { ...clone(s), patches: { mode: 'none' as const } };
    out.push({
      id: 'qol-relink',
      severity: 'error',
      message:
        'The QoL patch writes to fixed ROM addresses, and relink objects move code around, so the QoL patch cannot be applied to a relinked ROM (in either order).',
      suggestion: 'Turn the QoL patch off, or remove the relink objects.',
      fixes: [
        { label: 'Turn the QoL patch off', settings: noQol },
        { label: 'Remove the relink objects', settings: noRelink },
      ],
    });
  }

  // Interactions where QoL first (the default) gives a better result than Fuse first (docs/re/combo-order.md §5, §7).
  const banMarks = !!qol && fuse.weaponstat !== 'Vanilla' && qol.enableAutoEquipItems && qol.equipmentBans.weapons.length > 0;
  const skulaEncoding = !!qol && fuse.obfPickups === 'true' && qol.enableAllBosses;

  if (banMarks && s.order === 'fuse-then-qol') {
    out.push({
      id: 'weaponstat-equipment-bans',
      severity: 'warning',
      message:
        'Weapon stat randomization rebuilds the names of changed weapons. With Fuse first, the QoL "[X]" ban mark lands on the old, unused names, so banned weapons that Fuse changed show no mark (the ban itself still works).',
      suggestion:
        `Apply the QoL patch first to keep the marks (${presetOrderNote(s)}): Fuse then copies the marked names into the names it ` +
        'rebuilds. The marks are only cosmetic; the bans work in either order.',
      fixes: [{ label: 'Apply QoL first (keeps the marks)', settings: withOrder(s, 'qol-then-fuse') }],
    });
  }

  if (skulaEncoding) {
    out.push({
      id: 'obfpickups-allbosses',
      severity: 'warning',
      message:
        `"Obfuscate Pickups" encodes every pickup, but the QoL "All bosses" option adds a Skula pickup that it compares with the raw bytes of the item behind Graham. ` +
        (s.order === 'fuse-then-qol'
          ? 'With Fuse first the added pickup stays unencoded, and the comparison no longer matches.'
          : 'With QoL first Fuse also encodes the added pickup, but with a different key than the Graham item, so the comparison still breaks.'),
      suggestion: 'Turn "Obfuscate Pickups" off (or "All bosses"), or accept that the extra Skula pickup may misbehave.',
      fixes: [
        { label: 'Turn Obfuscate Pickups off', settings: withFuse(s, 'obfPickups', 'false') },
        ...(s.order === 'fuse-then-qol' ? [{ label: 'Apply QoL first', settings: withOrder(s, 'qol-then-fuse') }] : []),
      ],
    });
  }

  if (qol && qol.muteBGM && fuse.music !== 'Vanilla') {
    out.push({
      id: 'mutebgm-music',
      severity: 'info',
      message:
        s.order === 'qol-then-fuse'
          ? 'Mute BGM points every song at the silent track, so music pitch randomization only processes silence.'
          : 'Music pitch randomization changes songs that Mute BGM then silences.',
      suggestion: 'Either option makes the other pointless; set Music Pitch to Vanilla or turn Mute BGM off.',
      fixes: [{ label: 'Set Music Pitch to Vanilla', settings: withFuse(s, 'music', 'Vanilla') }],
    });
  }

  // QoL first is the default (DEFAULT_PATCH_ORDER) and needs no note: Fuse's checksum warning on the QoL-patched ROM
  // is expected and hidden (pipeline), and the order card says what the order changes. Fuse first is the other order:
  // its markers match only Fuse-first players, so it is named, with what it loses (docs/re/combo-order.md §3, §5, §7).
  if (qol && s.order === 'fuse-then-qol') {
    const losses: { what: string; gain: string }[] = [];
    if (banMarks) losses.push({ what: 'banned weapons that weapon stat randomization renames lose their "[X]" ban mark', gain: 'keeps the marks' });
    if (skulaEncoding) losses.push({ what: 'the Skula pickup that "All bosses" adds stays unencoded', gain: 'encodes the Skula pickup' });
    const note = presetOrderNote(s);
    out.push({
      id: 'fuse-first-markers',
      severity: 'info',
      message:
        "With Fuse first, the QoL patch is applied to Fuse's finished ROM, like using the two sites one after the other. The naming-screen corner markers are then Fuse's alone (they do not cover the QoL settings), so they match Fuse-first players and not players who apply the QoL patch first." +
        (losses.length ? ` Also, ${losses.map((l) => l.what).join('; and ')}.` : ''),
      suggestion: `Apply the QoL patch first unless you need to match Fuse-first players: ${note}.`,
      fixes: [{ label: losses.length ? `Apply QoL first (${losses.map((l) => l.gain).join(', ')})` : 'Apply QoL first', settings: withOrder(s, 'qol-then-fuse') }],
    });
  }

  if (qol && !qol.enableAutoEquipItems && (qol.equipmentBans.weapons.length > 0 || qol.equipmentBans.armor.length > 0)) {
    const c = clone(s);
    c.qol!.enableAutoEquipItems = true;
    out.push({
      id: 'equipment-bans-need-autoequip',
      severity: 'info',
      message: 'QoL equipment bans only take effect together with "Auto-equip pickups"; without it they are ignored (also by the Weapon Box).',
      suggestion: 'Turn on auto-equip, or clear the equipment bans.',
      fixes: [{ label: 'Turn on auto-equip', settings: c }],
    });
  }

  // The palette mod (cosmetic; docs/PALETTES.md). Its merge never overwrites a byte Fuse, an IPS patch or the QoL
  // patch wrote.
  const mod = s.palette && s.palette !== 'vanilla' ? paletteMod(s.palette) : undefined;
  if (mod) {
    const vanilla: CombinedSettings = { ...clone(s), palette: 'vanilla' };
    // "JonataGuitar's colors", "Masked Dedede's and JonataGuitar's colors" (a newer version has both)
    const whose = paletteArtists(mod).map((a) => `${a}'s`).join(' and ');
    if (hasRelinkObjects(s)) {
      out.push({
        id: 'palette-relink',
        severity: 'error',
        message: `Relink objects move data around, and the ${mod.name} palette mod recolors fixed addresses, so the two cannot be combined.`,
        suggestion: 'Set the palette to Vanilla, or remove the relink objects.',
        fixes: [
          { label: 'Use the vanilla palette', settings: vanilla },
          { label: 'Remove the relink objects', settings: { ...clone(s), patches: { mode: 'none' } } },
        ],
      });
    }
    if (fuse.palette !== 'Vanilla') {
      out.push({
        id: 'palette-fuse-shuffle',
        severity: 'info',
        message: `Fuse's "Palette Random" (${fuse.palette}) recolors room palettes first. ${mod.name} then fills in every color the shuffle left unchanged, so those rooms mix both color sets.`,
        suggestion: `Set Palette Random to Vanilla to see ${whose} colors everywhere, or keep both for a mixed look.`,
        fixes: [{ label: 'Set Palette Random to Vanilla', settings: withFuse(s, 'palette', 'Vanilla') }],
      });
    }
    // Measured overlap (docs/PALETTES.md): Shanoa's palette replaces 10 of the colors the mod gives Soma; the
    // Doppelganger writes cover 1 more color.
    const qolGraphics = qol ? [qol.character === 'shanoa' ? '"Play as: Shanoa"' : '', qol.enableDoppelganger ? '"Doppelganger soul sets"' : ''].filter(Boolean) : [];
    if (qolGraphics.length) {
      out.push({
        id: 'palette-qol-graphics',
        severity: 'info',
        message: `QoL graphics take precedence: ${qolGraphics.join(' and ')} keep${qolGraphics.length > 1 ? '' : 's'} the QoL patch's own colors where they overlap ${mod.name}; the mod recolors everything else.`,
        suggestion: 'Nothing to change; this is expected.',
        fixes: [],
      });
    }
    if (hasIps(s)) {
      out.push({
        id: 'palette-ips',
        severity: 'info',
        message: `IPS patches take precedence: every byte an IPS patch writes keeps the patch's value (also where it writes the original one), so where a patch overlaps ${mod.name} the patch's colors stay; the mod recolors everything else.`,
        suggestion: `Nothing to change if the patch's colors should win; remove the IPS patch to see ${whose} colors there too.`,
        fixes: [],
      });
    }
  }

  if (qol && hasIps(s)) {
    out.push({
      id: 'ips-with-qol',
      severity: 'info',
      message:
        'External IPS patches are applied by the Fuse stage (before or after randomizing). The QoL patch writes fixed addresses and was not tested together with them.',
      suggestion: 'Check that the IPS patches do not touch the areas the QoL patch uses.',
      fixes: [],
    });
  }

  // DiamondSoul (docs/DIAMONDSOUL-DESIGN.md 2.11); nothing while it is off or no mod is switched on.
  out.push(...analyzeDiamondCompatibility(s));

  return out;
}
