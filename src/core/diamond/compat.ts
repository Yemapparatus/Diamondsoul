// DiamondSoul compatibility notes (docs/DIAMONDSOUL-DESIGN.md 2.11), merged into analyzeCompatibility
// (src/core/compat.ts). Each entry has the same shape as the other compatibility warnings.

import type { CombinedSettings, DiamondSettings, DsModId } from '../../engines/types';
import type { CompatFix, CompatSeverity, CompatWarning } from '../compat';
import layout from '../../engines/diamond/layout.json';
import { sha256Hex } from '../../engines/fuse/sha256';
import { ipsFootprint, normalizeRanges, rangesOverlap, readIpsWrites } from '../../engines/palette/ips';
import { normalizeFuseOptions } from '../fuse/schema';
import { qolOption } from '../qol/schema';
import { normalizeQolSettings } from '../qol/settings';
import { DS_MODS, dsMod, dsModStatus } from './registry';
import { activeDiamondMods, arenaView, compactDiamondSettings, normalizeDiamondSettings, setDiamondEnabled, setDiamondModEnabled, setDiamondParam } from './settings';

interface LayoutJson {
  modules: Record<string, { sites?: string[]; trampolines?: string[] }>;
  sites: Record<string, { start: string; len: number }>;
  trampolines: Record<string, { start: string; len: number }>;
}
const LAYOUT = layout as unknown as LayoutJson;

/** Shallow settings copy with other DiamondSoul settings (the callers' clone covers the rest). */
function withDiamond(s: CombinedSettings, diamond: DiamondSettings | null): CombinedSettings {
  return { ...s, fuse: { seed: s.fuse.seed, options: { ...s.fuse.options } }, diamond };
}

function warn(id: string, severity: CompatSeverity, message: string, suggestion: string, fixes: CompatFix[] = []): CompatWarning {
  return { id, severity, message, suggestion, fixes };
}

const title = (id: DsModId) => dsMod(id)!.title;
/** The QoL card's label of the gear reset (read from the QoL schema, so the two never disagree). */
const GEAR_RESET_LABEL = qolOption('enableBossKillGearReset')?.label ?? 'Reset gear after boss kills';

/**
 * fusecv's JB-X patch for Fuse (aos_jb-x.ips), which DiamondSoul's JB-X follows with our own code: known by its size and
 * SHA-256, or by the two ranges it writes (file offsets: its stub at 0x0800F71C, 8 bytes, and its code at 0x0870A000,
 * 0xB8 bytes), so a copy with other bytes there counts too. A fingerprint only; none of its bytes is here.
 */
export const JBX_IPS = Object.freeze({
  size: 210,
  sha256: '84344a9bd8ad530f884bde377f174f716eda0ac1489c86772dd41c9799c4c2bf',
  footprint: [
    [0x00f71c, 0x00f724],
    [0x70a000, 0x70a0b8],
  ] as readonly (readonly [number, number])[],
});

/** The file is fusecv's JB-X patch (or a copy that writes at least its two ranges); a file Fuse rejects never is. */
export function isJbxIps(file: Uint8Array): boolean {
  const w = readIpsWrites(file);
  if (!w) return false;
  if (file.length === JBX_IPS.size && sha256Hex(file) === JBX_IPS.sha256) return true; // the hash only for a file of its size
  const fp = normalizeRanges(w.records);
  return JBX_IPS.footprint.every(([s, e]) => fp.some(([a, b]) => a <= s && b >= e));
}

/** The settings without the JB-X IPS files (no IPS patch left: none). */
function withoutJbxIps(s: CombinedSettings): CombinedSettings {
  const p = s.patches;
  if (p?.mode !== 'ips') return s;
  const before = p.before.filter((f) => !isJbxIps(f.bytes));
  const after = p.after.filter((f) => !isJbxIps(f.bytes));
  return { ...s, patches: before.length + after.length ? { mode: 'ips', before, after } : { mode: 'none' } };
}

export function analyzeDiamondCompatibility(s: CombinedSettings): CompatWarning[] {
  const out: CompatWarning[] = [];
  const ds = s.diamond;
  const active = activeDiamondMods(ds);
  // fusecv's JB-X loaded as an IPS: an error with DiamondSoul's JB-X on (both change the end of the room loader; the
  // engine's site check would stop generation), a warning with Second Julius on (it takes the IPS's Julius over), a
  // pointer to it otherwise (also with DiamondSoul off)
  const jbxFiles = s.patches?.mode === 'ips' ? [...s.patches.before, ...s.patches.after].filter((f) => isJbxIps(f.bytes)) : [];
  if (jbxFiles.length) {
    const names = [...new Set(jbxFiles.map((f) => f.name))].join(', ');
    if (active.includes('jbx')) {
      out.push(
        warn(
          'diamond-jbx-ips',
          'error',
          `fusecv's JB-X patch (${names}) is loaded as an IPS while DiamondSoul's ${title('jbx')} is on: both change the end of the game's room loader (0x0800F71C), so generation would stop.`,
          `Remove the JB-X IPS (DiamondSoul's ${title('jbx')} is its own version of it), or turn DiamondSoul's ${title('jbx')} off.`,
          [
            { label: 'Remove the JB-X IPS', settings: withDiamond(withoutJbxIps(s), ds ?? null) },
            { label: `Turn ${title('jbx')} off`, settings: withDiamond(s, setDiamondModEnabled(ds, 'jbx', false)) },
          ],
        ),
      );
    } else {
      const ours = `DiamondSoul has its own ${title('jbx')}, based on it: no Julius in boss or warp rooms, a kill counts for the rest of the seed, no QoL gear reset when he falls, and two more modes (one room per area, one area).`;
      // the IPS's kill runs the game's own HP <= 0 end of DamageEnemy, where the QoL gear reset sits (docs/re/diamond/jbx.md 6)
      const reset = s.qol ? normalizeQolSettings(s.qol).enableBossKillGearReset : false;
      const resetNote = reset ? ` With the QoL option "${GEAR_RESET_LABEL}", every kill of the IPS's Julius resets your gear.` : '';
      // with the master switch on the saved mods are the active ones; with it off, turning it on for JB-X would bring
      // back every mod saved in the settings, so that is a fix of its own and the first one turns on JB-X alone
      const allOn = setDiamondEnabled(setDiamondModEnabled(ds, 'jbx', true), true);
      const others = ds?.enabled ? [] : activeDiamondMods(allOn).filter((id) => id !== 'jbx');
      let use = allOn;
      if (others.length) {
        const alone = normalizeDiamondSettings(ds);
        for (const def of DS_MODS) alone.mods[def.id] = { ...alone.mods[def.id], enabled: def.id === 'jbx' };
        use = compactDiamondSettings({ ...alone, enabled: true });
      }
      const useFix: CompatFix = { label: `Use DiamondSoul's ${title('jbx')} instead`, settings: withDiamond(withoutJbxIps(s), use) };
      const plural = others.length > 1 ? 's' : '';
      const fixes = others.length
        ? [useFix, { label: `Turn DiamondSoul on with ${title('jbx')} (also turns on its ${others.length} other mod${plural})`, settings: withDiamond(withoutJbxIps(s), allOn) }]
        : [useFix];
      const how = others.length
        ? `remove the IPS and turn DiamondSoul on with ${title('jbx')} alone (or with the ${others.length} other mod${plural} saved in its settings)`
        : `remove the IPS and turn ${title('jbx')} on`;
      if (active.includes('juliusTwin')) {
        // Second Julius takes over a Julius with the vanilla on-damaged callback 0x080D1A45, which the IPS's Julius
        // keeps (julius_twin.asm jt_find): seen on the ruleset build, held at 1 HP for 375 swings (docs/re/diamond/jbx.md 6)
        out.push(
          warn(
            'diamond-jbx-ips-twin',
            'warning',
            `fusecv's JB-X patch (${names}) is loaded as an IPS while DiamondSoul's ${title('juliusTwin')} is on. The IPS's Julius keeps the game's own on-damaged callback, so ${title('juliusTwin')} takes him over as the real Julius and holds him at 1 HP: he cannot be beaten. ${ours}`,
            `Use DiamondSoul's ${title('jbx')} instead (${how}; ${title('juliusTwin')} leaves its Julius alone), or turn ${title('juliusTwin')} off.`,
            [useFix, { label: `Turn ${title('juliusTwin')} off`, settings: withDiamond(s, setDiamondModEnabled(ds, 'juliusTwin', false)) }],
          ),
        );
      } else {
        out.push(
          warn(
            'diamond-jbx-ips-info',
            'info',
            `fusecv's JB-X patch (${names}) is loaded as an IPS.${resetNote} ${ours}`,
            reset ? `To keep your gear at his kills, use DiamondSoul's version instead: ${how}.` : `Nothing to change; to use DiamondSoul's version instead, ${how}.`,
            fixes,
          ),
        );
      }
    }
  }
  if (!ds?.enabled || active.length === 0) return out;
  const fuse = normalizeFuseOptions(s.fuse.options);
  const n = normalizeDiamondSettings(ds);
  const has = (id: DsModId) => active.includes(id);
  const off = (id: DsModId): CompatFix => ({ label: `Turn ${title(id)} off`, settings: withDiamond(s, setDiamondModEnabled(ds, id, false)) });
  const dsOff: CompatFix = { label: 'Turn DiamondSoul off', settings: withDiamond(s, { ...ds, enabled: false }) };
  const patches = s.patches ?? { mode: 'none' };

  if (patches.mode === 'relink' && patches.objects.length > 0) {
    out.push(
      warn(
        'diamond-relink',
        'error',
        'DiamondSoul writes fixed ROM addresses, and relink objects move code around, so the two cannot be combined.',
        'Turn DiamondSoul off, or remove the relink objects.',
        [dsOff, { label: 'Remove the relink objects', settings: { ...withDiamond(s, ds), patches: { mode: 'none' } } }],
      ),
    );
  }

  // IPS patches that write a vanilla site an active mod changes: the pre-check refuses when the bytes differ.
  if (patches.mode === 'ips' && patches.before.length + patches.after.length > 0) {
    const fp = ipsFootprint([...patches.before, ...patches.after].map((f) => f.bytes));
    const hits: string[] = [];
    for (const id of active) {
      for (const mod of dsMod(id)!.modules) {
        // vanilla sites and the trampoline slots (unused text of the original game) the module overwrites
        const ranges = [...(LAYOUT.modules[mod]?.sites ?? []).map((x) => LAYOUT.sites[x]!), ...(LAYOUT.modules[mod]?.trampolines ?? []).map((x) => LAYOUT.trampolines[x]!)];
        for (const st of ranges) {
          const a = parseInt(st.start, 16) - 0x08000000;
          if (fp.length && rangesOverlap(fp, a, a + st.len)) hits.push(`${title(id)} (${st.start})`);
        }
      }
      if (fp.length && rangesOverlap(fp, 0x7b0000, 0x7d0000)) hits.push(`${title(id)} (the DiamondSoul block 0x087B0000-0x087CFFFF)`);
    }
    if (hits.length) {
      out.push(
        warn(
          'diamond-ips-site',
          'warning',
          `An IPS patch writes bytes that DiamondSoul also changes: ${[...new Set(hits)].join(', ')}. Generation stops with an error if the patch changed them.`,
          'Remove that IPS patch, or turn the named DiamondSoul mods off.',
        ),
      );
    }
  }

  if (has('chaosDvd')) {
    if (fuse.chaos === 'Double') {
      out.push(
        warn(
          'diamond-dvd-double',
          'warning',
          'Spiral DVD Chaos with Double Chaos: both cores move, so two moving spike emitters fill the screen (fusecv expected Double + Spiral to be undodgeable).',
          'Use Spiral Chaos (chaos=Spiral) with the DVD core, or turn Spiral DVD Chaos off.',
          [{ label: 'Set Final Boss to Spiral', settings: { ...withDiamond(s, ds), fuse: { seed: s.fuse.seed, options: { ...fuse, chaos: 'Spiral' } } } }, off('chaosDvd')],
        ),
      );
    } else if (fuse.chaos === 'Vanilla') {
      out.push(
        warn(
          'diamond-dvd-vanilla',
          'info',
          "Spiral DVD Chaos without Fuse's Spiral Chaos: the core moves, but it fires the normal 12-spike attack.",
          'Set the Final Boss option to Spiral for the intended "Spiral DVD" fight.',
          [{ label: 'Set Final Boss to Spiral', settings: { ...withDiamond(s, ds), fuse: { seed: s.fuse.seed, options: { ...fuse, chaos: 'Spiral' } } } }],
        ),
      );
    }
  }
  if (has('chaosDesperation') && fuse.chaos === 'Double' && n.mods.chaosDesperation.params.doubleChaos === 'none') {
    out.push(
      warn(
        'diamond-snake-double',
        'info',
        'Desperation snake with Double Chaos: the fight has no free memory for another snake, so no extra snake appears (the spoiler notes it).',
        'Use Vanilla or Spiral Chaos to get the desperation snake.',
      ),
    );
  }
  const swarmBosses = arenaView(ds).filter((b) => b.swarm);
  if (swarmBosses.length && fuse.enemy !== 'Vanilla') {
    out.push(
      warn(
        'diamond-swarm-enemy',
        'info',
        "Swarms with Fuse's enemy randomizer: Fuse keeps some room slots for its pickups, so a swarm may stay smaller or not appear.",
        'Nothing to change; raise "Room slots kept free" only if the boss misbehaves.',
      ),
    );
  }
  const bossMods = DS_MODS.filter((d) => (d.group === 'bosses' || d.group === 'arenas') && has(d.id));
  if (bossMods.length && fuse.boss === 'Dead-endShuffle') {
    out.push(
      warn(
        'diamond-boss-shuffle',
        'info',
        "Boss challenges with Fuse's boss shuffle: a modded boss can be the first boss you reach, at level 1 or 2.",
        'Nothing to change; the challenge follows the boss wherever the shuffle puts it.',
      ),
    );
  }
  if (has('weaponPerKill')) {
    const reset = s.qol ? normalizeQolSettings(s.qol).enableBossKillGearReset : false;
    if (!reset && n.mods.weaponPerKill.params.mirror === true) {
      out.push(
        warn(
          'diamond-weapon-mirror',
          'warning',
          `"The QoL gear reset returns to the newest weapon" needs the QoL option "${GEAR_RESET_LABEL}"; without it that option is ignored.`,
          'Turn on the QoL gear reset, or turn the option off.',
          [{ label: 'Turn the option off', settings: withDiamond(s, setDiamondParam(ds, 'weaponPerKill', 'mirror', false)) }],
        ),
      );
    }
    if (!reset) {
      out.push(
        warn(
          'diamond-weapon-noreset',
          'info',
          'New weapon at every boss kill without the QoL gear reset: each kill still swaps the weapon you hold.',
          'Nothing to change; this is expected.',
        ),
      );
    }
    // no note for a load by boss (the info note 'diamond-weapon-reload' of the review of 2026-10-24 is gone): since the
    // site owner's decision of the same day a resync keeps the weapon Soma holds as the last one given, like the armor,
    // so the QoL reset after a load returns it, also at an uncounted Julius or Graham (weapon_kill.asm wk_resync_last)
  }
  if (has('armorPerKill')) {
    const reset = s.qol ? normalizeQolSettings(s.qol).enableBossKillGearReset : false;
    if (!reset && n.mods.armorPerKill.params.mirror === true) {
      out.push(
        warn(
          'diamond-armor-mirror',
          'warning',
          `"The QoL gear reset returns to the newest armor" needs the QoL option "${GEAR_RESET_LABEL}"; without it that option is ignored.`,
          'Turn on the QoL gear reset, or turn the option off.',
          [{ label: 'Turn the option off', settings: withDiamond(s, setDiamondParam(ds, 'armorPerKill', 'mirror', false)) }],
        ),
      );
    }
    if (!reset) {
      out.push(
        warn(
          'diamond-armor-noreset',
          'info',
          'New armor at every boss kill without the QoL gear reset: each kill still swaps the armor you wear.',
          'Nothing to change; this is expected.',
        ),
      );
    }
  }
  if (activeDiamondMods(ds).some((id) => dsMod(id)!.testOnly)) {
    out.push(
      warn(
        'diamond-test-build',
        'warning',
        'Practice build: the boss gym is in the ROM. It is named -DSTEST and must not be used for races.',
        'Turn the gym off for a normal ROM.',
        [off('gym')],
      ),
    );
  }
  const notYet = active.filter((id) => !dsModStatus(id).implemented);
  if (notYet.length) {
    out.push(
      warn(
        'diamond-not-implemented',
        'info',
        `Not implemented yet, so switching ${notYet.length > 1 ? 'them' : 'it'} on changes nothing: ${notYet.map(title).join(', ')}.`,
        'Nothing to change; the switches are ready for when the mods land.',
      ),
    );
  }
  return out;
}
