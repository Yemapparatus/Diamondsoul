// PT1 integration skeptic (real ROM, AOS_ROM): the DiamondSoul ruleset ROM and the new test-preset ROMs through the
// real pipeline. For each build: every byte that differs from the same build with DiamondSoul off lies inside a
// layout.json allocation of a module the active mods need (header, credits, markers, core when a hooked module is on);
// the spoiler lines (preset name, file name, DiamondSoul block, speed rolls in the new tiers with +Sp / -Sp, no
// arrows, no boss rolled, Julius 500 HP, Kaizo +25 %, nothing outside the ruleset); the rolled name tags in the ROM;
// the off-equivalents of the ruleset give the DS-off ROM byte for byte. Nothing is written to disk but a JSON report.
// Usage: AOS_ROM=... node tools/verify/pt1/run.mjs int-rom.ts <outJson> [seeds=777,-5]

import fs from 'node:fs';
import type { CombinedSettings, DiamondSettings, DsModId } from '../../../src/engines/types';
import * as core from '../../../src/core';
import L from '../../../src/engines/diamond/layout.json';
import { modulesNeeded } from '../../../src/core/diamond/registry';
import { BOSS_ONLY_IDS, enemyNamePointer, readGameString } from '../../../src/engines/diamond/mods/enemySpeed';
// the tagged name of a rolled type: its EN pointer (the four shared boss types too: one name for their common enemies and their boss)
const tagPointer = (id: number) => enemyNamePointer(id);
import { makeEnv, sha1, type Any } from '../diamond/common';

const GBA = 0x08000000;
const hx = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const num = (s: string) => parseInt(s, 16);

interface Range {
  name: string;
  a: number;
  b: number;
}

/** The layout.json ranges the active mods may write (file offsets). */
function allowedRanges(d: DiamondSettings, test: boolean, qolGearReset: boolean): Range[] {
  const n = core.normalizeDiamondSettings(d);
  const active = core.activeDiamondMods(d, { allowTest: test });
  const mods = new Set<string>();
  for (const id of active) for (const m of modulesNeeded(core.dsMod(id)!, n.mods[id].params)) mods.add(m);
  const LM = L.modules as Any;
  if ([...mods].some((m) => LM[m]?.hook !== undefined)) mods.add('core');
  mods.add('header').add('credits');
  const out: Range[] = [];
  for (const m of mods) {
    const def = LM[m];
    if (!def) {
      out.push({ name: `!!unknown module ${m}`, a: 0, b: 0 });
      continue;
    }
    for (const [s, len] of def.rom ?? []) out.push({ name: `${m}.rom`, a: num(s) - GBA, b: num(s) - GBA + num(len) });
    for (const site of def.sites ?? []) {
      const x = (L.sites as Any)[site];
      out.push({ name: `${m}.site.${site}`, a: num(x.start) - GBA, b: num(x.start) - GBA + x.len });
    }
    for (const t of def.trampolines ?? []) {
      const x = (L.trampolines as Any)[t];
      out.push({ name: `${m}.tramp.${t}`, a: num(x.start) - GBA, b: num(x.start) - GBA + x.len });
    }
  }
  const own = (k: string) => {
    const x = (L.owned as Any)[k];
    out.push({ name: `owned.${k}`, a: num(x.start) - GBA, b: num(x.start) - GBA + x.len });
  };
  if (n.restampMarkers) own('markers');
  if (active.includes('enemySpeed') && n.mods.enemySpeed.params.tag !== 'none') own('enNamePtrs');
  if (active.includes('weaponPerKill') && n.mods.weaponPerKill.params.mirror !== false && qolGearReset) own('qolCodePool');
  return out;
}

function diffRegions(a: Uint8Array, b: Uint8Array, allowed: Range[]) {
  const outside: number[] = [];
  const perRegion = new Map<string, number>();
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const r = allowed.find((x) => i >= x.a && i < x.b);
    if (!r) outside.push(i);
    else perRegion.set(r.name, (perRegion.get(r.name) ?? 0) + 1);
  }
  return { outside, perRegion: Object.fromEntries(perRegion) };
}

const rd32 = (rom: Uint8Array, a: number) => (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0;

export async function main(args: string[]): Promise<number> {
  const outFile = args[0];
  const seeds = (args[1] ?? '777,-5').split(',').map(Number);
  const env = await makeEnv();
  const results: { id: string; ok: boolean; detail: string }[] = [];
  const report: Any = { builds: [] };
  const check = (id: string, ok: boolean, detail = '') => {
    results.push({ id, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ': ' + detail : ''}`);
  };
  const gen = async (s: CombinedSettings, test: boolean, presetId?: string) =>
    (await core.generateCombined(env.clean, s, { fuse: env.fuse, qol: env.qol, palette: env.palette }, { identity: env.identity, diamondTest: test, presetId: presetId ?? null })) as Any;

  // ---------------------------------------------------------------- 1. the DiamondSoul ruleset (production run)
  for (const seed of seeds) {
    const s = core.applyCombinedPreset('DiamondSoul');
    s.fuse.seed = seed;
    const r = await gen(s, false, 'DiamondSoul');
    const off = await gen({ ...s, diamond: null }, false);
    const tag = `ruleset seed ${seed}`;
    const allowed = allowedRanges(s.diamond!, false, !!s.qol?.enableBossKillGearReset);
    const d = diffRegions(r.rom, off.rom, allowed);
    check(`${tag}: writes inside allocations`, d.outside.length === 0, `${d.outside.length} bytes outside${d.outside.length ? ' first ' + d.outside.slice(0, 8).map((i) => hx(i + GBA)).join(' ') : ''}; per region ${JSON.stringify(d.perRegion)}`);
    const glyphSites = ['speedGlyphs', 'speedGlyphWidths'].map((k) => (L.sites as Any)[k]);
    const glyphTouched = glyphSites.some((x: Any) => {
      const a = num(x.start) - GBA;
      for (let i = a; i < a + x.len; i++) if (r.rom[i] !== off.rom[i]) return true;
      return false;
    });
    check(`${tag}: retired glyph sites untouched`, !glyphTouched);
    // off-equivalents of the ruleset: the DS-off ROM byte for byte
    for (const [what, dd] of [
      ['master off', { ...s.diamond!, enabled: false }],
      ['enabled:false', { enabled: false }],
      ['enabled, no mods', { enabled: true }],
    ] as [string, DiamondSettings][]) {
      const x = await gen({ ...s, diamond: dd }, false);
      check(`${tag}: off-equivalent "${what}" = DS-off ROM`, sha1(x.rom) === sha1(off.rom) && x.filename === off.filename, `${sha1(x.rom).slice(0, 12)} vs ${sha1(off.rom).slice(0, 12)}; ${x.filename}`);
    }
    // the gym alone in a production run changes nothing; in a dev run with the ruleset it is a -DSTEST build
    const gymS = { ...s, diamond: core.setDiamondModEnabled(s.diamond, 'gym', true) };
    const gp = await gen(gymS, false, 'DiamondSoul');
    check(`${tag}: ruleset + gym, production run = ruleset ROM`, sha1(gp.rom) === sha1(r.rom), `${gp.filename}`);
    const gd = await gen(gymS, true, 'DiamondSoul');
    check(`${tag}: ruleset + gym, dev run is -DSTEST`, /DSTEST/.test(gd.filename) && /TEST BUILD/.test(gd.spoiler), gd.filename);

    // spoiler
    const lines: string[] = r.spoiler.split('\n');
    check(`${tag}: file name`, r.filename === `aosrand_${seed}_(csqol)_(ds).gba`, r.filename);
    check(`${tag}: Preset line`, lines.includes('Preset: DiamondSoul'), lines.find((l) => l.startsWith('Preset')) ?? '');
    check(`${tag}: no TEST BUILD / DSTEST`, !/TEST BUILD|DSTEST/.test(r.spoiler));
    check(`${tag}: Fuse settings weaponstat`, (lines.find((l) => l.startsWith('Fuse settings: ')) ?? '').includes('weaponstat=RandomExcludeStarter'));
    const i0 = lines.findIndex((l) => l.startsWith('DiamondSoul: applied'));
    const i1 = lines.findIndex((l, i) => i > i0 && l.startsWith('Naming-screen markers'));
    const block = lines.slice(i0, i1 > 0 ? i1 : undefined);
    const text = block.join('\n');
    report.builds.push({ tag, filename: r.filename, block });
    const speed = block.find((l) => /Enemy speed \(/.test(l)) ?? '';
    check(`${tag}: speed line ranges`, /115-125 % speed, slower = 50-75 %/.test(speed) && /other bosses never rolled/.test(speed), speed.slice(0, 160));
    const rolls = [...speed.matchAll(/0x([0-9A-F]{2}) ([^,]+?) (\d+)% speed \(([+-]Sp)\)/g)].map((m) => ({ id: parseInt(m[1]!, 16), name: m[2]!, pct: Number(m[3]), tag: m[4]! }));
    const cnt = speed.match(/(\d+) faster, (\d+) slower of (\d+) types/);
    check(`${tag}: speed roll count`, !!cnt && rolls.length === Number(cnt[1]) + Number(cnt[2]), `${rolls.length} parsed vs ${cnt?.[0]}`);
    const badPct = rolls.filter((x) => ![115, 120, 125, 75, 70, 65, 60, 55, 50].includes(x.pct) || (x.pct > 100) !== (x.tag === '+Sp'));
    check(`${tag}: speed tiers and tags`, badPct.length === 0, `bad ${JSON.stringify(badPct)}; tiers seen ${[...new Set(rolls.map((x) => x.pct))].sort().join('/')}`);
    // the four shared boss types (Creaking Skull, Manticore, Great Armor, Big Golem) are rolled for their common enemies and their boss
    check(`${tag}: no boss rolled`, !rolls.some((x) => BOSS_ONLY_IDS.includes(x.id)), '');
    check(`${tag}: no arrows / ++ / --`, !/[↑↓]|\+\+Sp|--Sp/.test(text));
    // the tags in the ROM: each rolled type's EN pointer now points to "<name>[ ,]..[+-]Sp"
    const strings = (L.modules as Any).enemySpeed.rom[1];
    const sa = num(strings[0]);
    const sb = sa + num(strings[1]);
    const tagBad: string[] = [];
    for (const x of rolls) {
      const p = rd32(r.rom, tagPointer(x.id));
      const t = readGameString(r.rom, p);
      const str = t ? String.fromCharCode(...t.map((c) => (c < 128 ? c : 63))) : null;
      if (p < sa || p >= sb || !str || !str.endsWith(x.tag) || /\+\+|--/.test(str)) tagBad.push(`0x${x.id.toString(16)} ${hx(p)} ${str}`);
    }
    // and no non-rolled type got a tag
    for (let id = 0; id < 0x80; id++) {
      if (rolls.some((x) => x.id === id)) continue;
      const p = rd32(r.rom, enemyNamePointer(id));
      if (p >= sa && p < sb) tagBad.push(`unrolled 0x${id.toString(16)} tagged`);
    }
    check(`${tag}: ROM name tags`, tagBad.length === 0, tagBad.slice(0, 6).join(' | ') + ` (${rolls.length} tagged)`);
    report.builds[report.builds.length - 1].tags = rolls.map((x) => {
      const t = readGameString(r.rom, rd32(r.rom, tagPointer(x.id)));
      return t ? String.fromCharCode(...t.map((c) => (c < 128 ? c : 63))) : null;
    });
    // the five bosses: an effect AND a swarm each; nothing else
    const room = block.find((l) => l.startsWith('  Room effects: ')) ?? '';
    const swarms = block.find((l) => l.startsWith('  Swarms: ')) ?? '';
    for (const nm of ['Creaking Skull', 'Manticore', 'Great Armor', 'Big Golem', 'Legion']) {
      check(`${tag}: ${nm} effect+swarm`, new RegExp(`${nm} (windy|bouncy)`).test(room) && new RegExp(`${nm} (Ghosts|Winged Skeletons|Medusa Heads|Zombies)`).test(swarms), `${room.match(new RegExp(`${nm} \\w+`))?.[0]} / ${swarms.match(new RegExp(`${nm} [\\w ]+`))?.[0]}`);
    }
    check(`${tag}: no other boss effect/swarm`, !/(Headhunter|Death|Julius|Graham|Chaos|Balore) (windy|bouncy|Ghosts|Winged|Medusa|Zombies)/.test(room + swarms), '');
    check(`${tag}: Julius 500 HP`, /a second Julius with 500 HP/.test(text), (block.find((l) => /Julius/.test(l)) ?? '').slice(0, 140));
    check(`${tag}: Kaizo final +25`, /final form \(phase 3\) at \+25%/.test(text));
    check(`${tag}: Headhunter 100%`, /a second Headhunter with 100% of her HP/.test(text));
    check(`${tag}: Death hard rate`, /a homing sickle every 64 frames/.test(text));
    check(`${tag}: nothing outside the ruleset`, !/Death phase 2|Double Balore|Graham always|Gym|DEBUG|second round/i.test(text), '');
  }

  // ---------------------------------------------------------------- 2. the new test presets (dev runs on CopperSoul 2026)
  const tests: [string, RegExp][] = [
    ['test-death-phase2-double', /Death phase 2/i],
    ['test-death-phase2-speed', /Death phase 2/i],
    ['test-double-balore-stacked', /Double Balore/i],
    ['test-kaizo-graham', /Kaizo Graham/i],
    ['speed-allplus', /Enemy speed/],
  ];
  for (const [id, re] of tests) {
    const s = core.applyCombinedPreset('CopperSoul2026');
    s.fuse.seed = 4242;
    s.diamond = core.applyDiamondPreset(id, null);
    const r = await gen(s, true);
    const off = await gen({ ...s, diamond: null }, true);
    const allowed = allowedRanges(s.diamond, true, !!s.qol?.enableBossKillGearReset);
    const d = diffRegions(r.rom, off.rom, allowed);
    check(`preset ${id}: writes inside allocations`, d.outside.length === 0, `${d.outside.length} outside${d.outside.length ? ' first ' + d.outside.slice(0, 8).map((i) => hx(i + GBA)).join(' ') : ''}; ${JSON.stringify(d.perRegion)}`);
    const lines: string[] = r.spoiler.split('\n');
    const i0 = lines.findIndex((l) => l.startsWith('DiamondSoul: applied'));
    const i1 = lines.findIndex((l, i) => i > i0 && l.startsWith('Naming-screen markers'));
    const block = lines.slice(i0, i1 > 0 ? i1 : undefined);
    report.builds.push({ tag: id, filename: r.filename, block });
    // the gym presets are -DSTEST builds; speed-allplus (a test-only choice, no gym) is not
    check(`preset ${id}: -DSTEST (gym presets only), block names it`, (id === 'speed-allplus' ? !/DSTEST/.test(r.filename) : /DSTEST/.test(r.filename)) && re.test(block.join('\n')), r.filename);
    if (id === 'speed-allplus') {
      const speed = block.find((l) => /Enemy speed \(/.test(l)) ?? '';
      const rolls = [...speed.matchAll(/0x([0-9A-F]{2}) ([^,]+?) (\d+)% speed \(([+-]Sp)\)/g)].map((m) => ({ id: parseInt(m[1]!, 16), name: m[2]!, pct: Number(m[3]) }));
      const bossy = rolls.filter((x) => /Creaking|Manticore|Great Armor|Big Golem|Balore|Headhunter|Death|Legion|Julius|Graham|Chaos|Dracula|Soma/i.test(x.name));
      check(`preset ${id}: every rolled type 125%, no boss-named type`, rolls.length > 50 && rolls.every((x) => x.pct === 125) && bossy.length === 0, `${rolls.length} rolled; boss-like ${JSON.stringify(bossy)}`);
      report.allplusNames = rolls.map((x) => `0x${x.id.toString(16)} ${x.name}`);
    }
  }

  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ results, ...report }, null, 1));
  const fails = results.filter((r) => !r.ok);
  console.log(`\n${results.length - fails.length}/${results.length} passed; Fuse runs ${env.fuseRuns()}`);
  return fails.length ? 1 : 0;
}
