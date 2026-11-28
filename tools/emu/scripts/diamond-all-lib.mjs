// tools/emu/scripts/diamond-all-lib.mjs - "every DiamondSoul mod at once" settings and baselines, shared by the
// integration test (tests/diamond-all.test.ts), the ROM builder (diamond-all-roms.mjs) and the emulator smoke run
// (diamond-all-smoke.mjs), so all three use the same combination.
//
// `core` is the project's src/core module (imported by vitest, or loaded through Vite's SSR loader by the scripts).

/** The four boss challenges, the only bosses with a swarm and an arena effect since 2026-10-22. */
export const CHALLENGE_BOSSES = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem'];

/**
 * Every DiamondSoul mod on: the "DiamondSoul (test, with experimental)" preset (Great Armor and Big Golem with a random
 * swarm and arena, Double Headhunter included), plus the Creaking Skull and Manticore challenges (their defaults: a
 * random swarm and a windy-or-bouncy arena), Double Balore (stacked), Death phase 2: sickles and Legion: tough corpses,
 * early lasers (each its own test preset), the armor per kill (since 2026-10-24, beside the weapon), Curse damage at
 * 40 %, Curse of Scimitar and JB-X (since 2026-11-07, every room: Julius in every room but the boss and warp rooms, so
 * also in the gym's rooms in front of the boss doors). The switches
 * retired on 2026-10-22 (Windy / bouncy arenas, Boss swarms, the Legion and Balore challenges, Graham always faster,
 * Death phase 2 double / +25 % speed) and Double Balore (second round) are never on.
 * `test`: a test build on top: the DEBUG boss gym (god mode), the Double Chaos snake block (staticBuffer) and the wild
 * speed profile, so every vanilla site and trampoline DiamondSoul writes is written at once. (The speed name tag is
 * always the text tag since 2026-10-20; the former arrow-glyph sites are no longer written by any build.)
 * `kaizo`: fusecv's Kaizo Graham (final version, his final form at +25 %) too (the DiamondSoul ruleset's Graham;
 * without it no mod changes Graham). The build needs the Kaizo Graham file in the relink adapter's store first
 * (KAIZO_TAR, registered as 'bundled').
 */
export function allModsSettings(core, { test = false, kaizo = false } = {}) {
  let d = core.DIAMOND_PRESETS.find((p) => p.id === 'test-all').settings();
  for (const b of CHALLENGE_BOSSES) d = core.setDiamondModEnabled(d, b, true);
  d = core.setDiamondModEnabled(d, 'doubleBaloreTogether', true);
  d = core.setDiamondModEnabled(d, 'deathPhase2Sickles', true);
  d = core.setDiamondModEnabled(d, 'legionCorpses', true);
  d = core.setDiamondModEnabled(d, 'armorPerKill', true);
  d = core.setDiamondModEnabled(d, 'curseDamage', true);
  d = core.setDiamondParam(d, 'curseDamage', 'percent', 40); // not the game's 25 %, so the patch is written
  d = core.setDiamondModEnabled(d, 'scimitarCurse', true);
  d = core.setDiamondModEnabled(d, 'jbx', true);
  if (kaizo) {
    d = core.setDiamondModEnabled(d, 'kaizoGraham', true);
    d = core.setDiamondParam(d, 'kaizoGraham', 'variant', 'final');
    d = core.setDiamondParam(d, 'kaizoGraham', 'finalSpeed', '25');
  }
  if (test) {
    d = core.setDiamondModEnabled(d, 'gym', true);
    d = core.setDiamondParam(d, 'gym', 'god', true);
    d = core.setDiamondParam(d, 'chaosDesperation', 'doubleChaos', 'staticBuffer');
    d = core.setDiamondParam(d, 'enemySpeed', 'profile', 'wild');
  }
  return d;
}

/**
 * The baselines the user asked for: CopperSoul 2026 + QoL CopperSoul (both orders), IronSoul (+ QoL IronSoul), a
 * Fuse-only preset with boss shuffle and area rando, and Double Chaos (AreaExpert: also unlimited enemy shuffle and
 * random enemy stats). `palette`: the Symphony of the Colors palette mod on as well.
 * `ruleset` (2026-10-20): the combined preset "DiamondSoul" (Fuse IronSoul + weaponstat=RandomExcludeStarter, QoL
 * IronSoul, the preset's order: QoL first since the second play-test; the preset's palette, Symphony of the Colors);
 * its own DiamondSoul ruleset is replaced by every mod, with Kaizo Graham (`kaizo`: the ruleset's Graham).
 * Every preset applies the QoL patch first since 2026-10-20, so `cs2026` names Fuse first explicitly (both orders stay
 * covered); the others follow their preset.
 */
export const ALL_BASELINES = [
  { id: 'cs2026', preset: 'CopperSoul2026', seed: 424242, order: 'fuse-then-qol' },
  { id: 'cs2026-qf', preset: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse' },
  { id: 'ironsoul', preset: 'IronSoul', seed: 31337 },
  { id: 'area', preset: 'fuse:Area', seed: 4242 },
  { id: 'expert', preset: 'fuse:AreaExpert', seed: 4242 },
  { id: 'cs2026-pal', preset: 'CopperSoul2026', seed: 424242, palette: true },
  { id: 'ruleset', preset: 'DiamondSoul', seed: 424242, kaizo: true, palette: true },
];

/** fusecv's Kaizo Graham file (repo-relative), registered as 'bundled' in the relink adapter for a `kaizo` build. */
export const KAIZO_TAR = 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar';

/** The all-mods DiamondSoul settings of a baseline (`kaizo` baselines: with Kaizo Graham). */
export function baselineDiamond(core, b, { test = false } = {}) {
  return allModsSettings(core, { test, kaizo: !!b?.kaizo });
}

/** Combined settings of a baseline with the given DiamondSoul settings (the palette mod only with `palette`). */
export function baselineSettings(core, b, diamond) {
  const s = core.applyCombinedPreset(b.preset);
  s.fuse.seed = b.seed;
  if (b.order) s.order = b.order;
  s.palette = b.palette ? 'symphony' : 'vanilla';
  s.diamond = diamond;
  return s;
}

/**
 * Kaizo Graham is linked in a ROM: the stub at his first form's update (0x080D42A8, layout.json site kaizoG1Fsm) is
 * `ldr r3, [pc]; bx r3` to a word in his slot 0x087C8000-0x087CBFFF.
 */
export function kaizoLinked(rom) {
  const o = 0x080d42a8 - 0x08000000;
  if (rom.length < o + 8 || rom[o] !== 0x00 || rom[o + 1] !== 0x4b || rom[o + 2] !== 0x18 || rom[o + 3] !== 0x47) return false;
  const w = (rom[o + 4] | (rom[o + 5] << 8) | (rom[o + 6] << 16) | (rom[o + 7] << 24)) >>> 0;
  return w >= 0x087c8000 && w < 0x087cc000;
}

/**
 * The frame hooks a DiamondSoul ROM installs: bit i set when hook-table entry i is not 0 (the header's word at +0x14
 * points to the table). Returns 0 for a ROM without DiamondSoul.
 */
export function installedHooks(rom) {
  const GBA = 0x08000000;
  const at = 0x087b0000 - GBA;
  if (rom.length < at + 0x20 || String.fromCharCode(...rom.subarray(at, at + 5)) !== 'DSOUL') return 0;
  const rd = (o) => (rom[o] | (rom[o + 1] << 8) | (rom[o + 2] << 16) | (rom[o + 3] << 24)) >>> 0;
  const table = rd(at + 0x14);
  if (!table) return 0;
  let mask = 0;
  for (let i = 0; i < 16; i++) if (rd(table - GBA + 4 * i)) mask |= 1 << i;
  return mask;
}
