// Skeptic: every DiamondSoul write lies inside the design's allocation map (docs/DIAMONDSOUL-DESIGN.md 5, typed into
// common.ts, not read from layout.json), only in the ranges of the mods that are on, never on a byte Fuse / the QoL /
// the palette merge wrote (except the declared overwrites), for random mod combinations x Fuse presets (boss shuffle,
// area / door rando, Double / Spiral Chaos, enemy and weapon stat rando, Fuse palette shuffle, music) x QoL on/off and
// both orders x the Symphony of the Colors palette mod on/off. Per combination also:
//   * markers: the table equals combo-oracle.js's ChecksumDisplay over the FINAL ROM (CD ranges restored from Fuse's
//     input); with the palette mod the table equals the one of the same settings without it (palette never counts),
//     and DiamondSoul's own bytes are the same with and without it; restampMarkers=false keeps Fuse's table;
//   * different DiamondSoul settings on one baseline -> different marker tables;
//   * determinism (generated twice), share link round trip (parse -> same settings -> re-encode -> same URL -> same ROM);
//   * the owned overwrites: EN name pointers re-pointed into the speed string block, the QoL mirror literal (one word,
//     old value 0x08014576, new value in DiamondSoul RAM).
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs alloc-matrix.ts [randomBaselines=6] [filter]

import type { CombinedSettings, DiamondSettings, PatchOrder } from '../../../src/engines/types';
import * as core from '../../../src/core';
import {
  GBA,
  H,
  REGIONS,
  DS_BLOCK,
  allMods,
  allowedRegions,
  appliedMods,
  describe,
  loadOracle,
  makeEnv,
  mulberry32,
  pick,
  randomDiamond,
  randomFuseOptions,
  randomParam,
  randomQol,
  regionAt,
  sha1,
  type Any,
} from './common';

interface Baseline {
  id: string;
  preset?: string;
  custom?: Record<string, string>;
  random?: boolean;
  seed: number;
  order?: PatchOrder;
  qol?: 'CopperSoul' | 'IronSoul' | 'random' | null;
  palette?: boolean;
}

const BASELINES: Baseline[] = [
  { id: 'cs26-fq', preset: 'CopperSoul2026', seed: 424242 },
  { id: 'cs26-qf', preset: 'CopperSoul2026', seed: 777, order: 'qol-then-fuse' },
  { id: 'cs26-fq-pal', preset: 'CopperSoul2026', seed: -5, palette: true },
  { id: 'cs26-qf-pal', preset: 'CopperSoul2026', seed: 2147483647, order: 'qol-then-fuse', palette: true },
  { id: 'cs24-fq', preset: 'CopperSoul2024', seed: 3 },
  { id: 'iron-qf', preset: 'IronSoul', seed: 31337, order: 'qol-then-fuse' },
  { id: 'iron-fq-pal', preset: 'IronSoul', seed: 0, palette: true },
  { id: 'area', preset: 'fuse:Area', seed: 4242 },
  { id: 'expert', preset: 'fuse:AreaExpert', seed: 4242 },
  { id: 'expert-qf-pal', preset: 'fuse:AreaExpert', seed: -2147483648, qol: 'CopperSoul', order: 'qol-then-fuse', palette: true },
  { id: 'door-qol', preset: 'fuse:DoorAllBosses', seed: 99, qol: 'IronSoul' },
  { id: 'spicy-pal', preset: 'fuse:SpicyNormal', seed: 12345, palette: true },
  { id: 'statspiral-qol', preset: 'fuse:SGLive2025_StatSpiral', seed: 8, qol: 'CopperSoul' },
  { id: 'normal', preset: 'fuse:Normal', seed: 0 },
  {
    id: 'custom-weap',
    custom: { weaponstat: 'Random', music: 'RandomHV', palette: 'Harsh', chaos: 'Double', area: 'DoorRandom', boss: 'Dead-endShuffle', enemystat: 'RandomElementOnly', startweap: 'RandAny', enemy: 'RandomNoLimit' },
    seed: 55,
    qol: 'CopperSoul',
  },
  {
    id: 'custom-weap-qf-pal',
    custom: { weaponstat: 'RandomExcludeStarter', music: 'RandomSafe', palette: 'Mode1', chaos: 'Spiral', area: 'AreaRandomLite', boss: 'Dead-endShuffle', enemystat: 'Random', startweap: 'RandTop' },
    seed: -123456,
    qol: 'random',
    order: 'qol-then-fuse',
    palette: true,
  },
];

function settingsOf(b: Baseline, rnd: () => number): CombinedSettings {
  let s: CombinedSettings;
  if (b.preset) s = core.applyCombinedPreset(b.preset);
  else s = { fuse: { seed: 0, options: core.defaultFuseOptions() }, qol: null, order: 'fuse-then-qol', patches: { mode: 'none' }, diamond: null };
  if (b.custom) s.fuse.options = { ...s.fuse.options, ...b.custom };
  if (b.random) s.fuse.options = randomFuseOptions(rnd);
  s.fuse.seed = b.seed;
  if (b.qol === 'CopperSoul' || b.qol === 'IronSoul') s.qol = core.applyQolPreset(b.qol);
  else if (b.qol === 'random') s.qol = randomQol(rnd);
  else if (b.qol === null) s.qol = null;
  if (b.order) s.order = b.order;
  if (b.palette) s.palette = 'symphony';
  s.diamond = null;
  return s;
}

const rd32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
function readStr(b: Uint8Array, ptr: number): number[] | null {
  const o = ptr - GBA;
  if (ptr < GBA || o + 4 > b.length || b[o] !== 1 || b[o + 1] !== 0) return null;
  const out: number[] = [];
  for (let k = 2; k < 80 && o + k + 1 < b.length; k++) {
    if (b[o + k] === 6 && b[o + k + 1] === 10) return out;
    out.push(b[o + k]!);
  }
  return null;
}
const tableOf = (b: Uint8Array) => Buffer.from(b.subarray(0x701400, 0x701430)).toString('hex');

export async function main(args: string[]): Promise<number> {
  const nRandom = Number(args[0] ?? 6);
  const filter = args[1] ? new RegExp(args[1]) : null;
  const env = await makeEnv();
  const O = loadOracle();
  const { clean, palPatched } = env;
  const rnd = mulberry32(0xa110c8);
  const fails: string[] = [];
  const notes: string[] = [];
  const coverage = new Map<string, number>();
  let combos = 0;
  let roms = 0;
  const baselines = [...BASELINES];
  for (let k = 0; k < nRandom; k++) {
    baselines.push({
      id: `random-${k}`,
      random: true,
      seed: (Math.floor(rnd() * 4294967296) - 2147483648) | 0,
      qol: rnd() < 0.75 ? 'random' : null,
      order: rnd() < 0.5 ? 'fuse-then-qol' : 'qol-then-fuse',
      palette: rnd() < 0.5,
    });
  }
  // single-mod rotation: every mod alone in at least two baselines
  const modIds = core.DS_MODS.map((m) => m.id);
  let rot = 0;
  const allDigests: string[] = [];

  for (const b of baselines) {
    if (filter && !filter.test(b.id)) continue;
    const base = settingsOf(b, rnd);
    const label0 = `${b.id} (${describe(base)})`;
    let plain: Any;
    try {
      plain = await env.gen(base, true);
    } catch (e) {
      notes.push(`${label0}: baseline generation failed (${(e as Error).message.slice(0, 120)}); skipped`);
      continue;
    }
    roms++;
    const P = plain.rom as Uint8Array;
    // preconditions: DS block empty, trampolines untouched by Fuse/QoL/palette
    for (let o = DS_BLOCK[0]; o < DS_BLOCK[1]; o++) if (P[o] !== 0) { fails.push(`${label0}: plain ROM has a non-zero byte in the DiamondSoul block at ${H(o + GBA)}`); break; }
    for (let o = 0x1075a0; o < 0x1075c0; o++) if (P[o] !== clean[o]) { fails.push(`${label0}: plain ROM changed the trampoline slots at ${H(o + GBA)}`); break; }
    // the Fuse input's CD ranges equal the clean ROM's (QoL never writes them) -> restoring from clean is exact
    let fuseInput: Uint8Array = clean;
    if (base.qol && base.order === 'qol-then-fuse') {
      fuseInput = env.qol.patch(clean, base.qol) as Uint8Array;
      for (const [a, z] of [[O.CD_TABLE, O.CD_CODE_END], [O.CD_HOOK, O.CD_HOOK + 8]] as const) {
        for (let o = a; o < z; o++) if (fuseInput[o] !== clean[o]) { fails.push(`${label0}: QoL writes the ChecksumDisplay range at ${H(o + GBA)}`); break; }
      }
    }
    // oracle sanity on the plain ROM (Fuse's own table) where Fuse ran last on the final bytes
    if ((!base.qol || base.order === 'qol-then-fuse') && !base.palette) {
      const rep = O.checksumDisplayReport(P, fuseInput);
      if (!rep.reimplementationMatches) fails.push(`${label0}: combo-oracle does not reproduce Fuse's own marker table on the plain ROM`);
    }
    const qol = base.qol;
    const test0 = rnd() < 0.5;
    const list: [string, DiamondSettings, boolean][] = [
      ['all (production)', allMods(false), false],
      ['all + gym/test sites (test build)', allMods(true), true],
    ];
    for (let k = 0; k < 2; k++) {
      const id = modIds[rot++ % modIds.length]!;
      const def = core.dsMod(id)!;
      const test = def.testOnly === true || rnd() < 0.5;
      let d: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, id, true);
      for (const p of def.params as Any[]) if (!p.locked && (!p.testOnly || test) && rnd() < 0.6) d = core.setDiamondParam(d, id, p.id, randomParam(rnd, p, test));
      list.push([`single ${id}${test ? ' (test)' : ''}`, d, test]);
    }
    for (let k = 0; k < 3; k++) {
      const test = k === 0 ? test0 : rnd() < 0.5;
      list.push([`random ${k}${test ? ' (test)' : ''}`, randomDiamond(rnd, test, 0.45, { restamp: true }), test]);
    }
    list.push(['random, restampMarkers=false', randomDiamond(rnd, false, 0.5, { restamp: false }), false]);

    const tables = new Map<string, string>(); // canonical DS bytes -> table
    for (const [what, d, test] of list) {
      const label = `${label0} [${what}]`;
      const s: CombinedSettings = { ...base, diamond: d };
      combos++;
      let r: Any;
      try {
        r = await env.gen(s, test);
      } catch (e) {
        fails.push(`${label}: generation threw ${(e as Error).name}: ${(e as Error).message.slice(0, 300)}`);
        continue;
      }
      roms++;
      const F = r.rom as Uint8Array;
      allDigests.push(sha1(F));
      if (F.length !== P.length) fails.push(`${label}: ROM size ${F.length} != ${P.length}`);
      const applied = appliedMods(d, test);
      const allowed = allowedRegions(d, test, qol);
      const changedIn = new Map<string, number>();
      const bad: string[] = [];
      for (let i = 0; i < F.length; i++) {
        if (F[i] === P[i]) continue;
        const reg = regionAt(i);
        if (!reg) {
          if (bad.length < 6) bad.push(`outside every DiamondSoul range: ${H(i + GBA)} ${P[i]!.toString(16)}->${F[i]!.toString(16)}`);
          continue;
        }
        changedIn.set(reg.name, (changedIn.get(reg.name) ?? 0) + 1);
        if (!allowed.has(reg.name) && bad.length < 6) bad.push(`${reg.name} written although its mod/option is off: ${H(i + GBA)}`);
        if (reg.kind !== 'owned' && P[i] !== clean[i] && bad.length < 6) bad.push(`overwrites a byte another stage wrote: ${H(i + GBA)} (${reg.name}) clean ${clean[i]!.toString(16)} plain ${P[i]!.toString(16)}`);
        if (reg.name !== 'markers' && palPatched[i] !== clean[i] && bad.length < 6) bad.push(`writes a palette-mod byte at ${H(i + GBA)}`);
      }
      for (const x of bad) fails.push(`${label}: ${x}`);
      for (const k of changedIn.keys()) coverage.set(k, (coverage.get(k) ?? 0) + 1);
      // header present iff something applied
      const magic = String.fromCharCode(...F.subarray(0x7b0000, 0x7b0005));
      if (applied.length && magic !== 'DSOUL') fails.push(`${label}: no DSOUL header although ${applied.join(',')} applied`);
      if (!applied.length && sha1(F) !== sha1(P)) fails.push(`${label}: nothing applied but ROM differs`);
      // required writes (sanity: the combination really did something)
      const need: [string, string][] = [
        ['chaosDvd', 'chaosDvd'],
        ['chaosDesperation', 'chaosDesperation'],
        ['weaponPerKill', 'weaponPerKill'],
        ['doubleHeadhunter', 'doubleHeadhunter'],
        ['juliusTwin', 'juliusTwin'],
        ['doubleBalore', 'doubleBalore'],
        ['doubleBaloreTogether', 'doubleBaloreTogether'],
        ['doubleBaloreTogether', 'dbtPalHand'],
        ['kaizoGraham', 'kaizoGraham'],
        ['deathSickles', 'deathNormal'],
        ['enemySpeed', 'enemySpeed'],
        ['grahamSpeed', 'enemySpeed'],
      ];
      for (const [m, reg] of need) if (applied.includes(m) && !changedIn.has(reg)) fails.push(`${label}: ${m} applied but nothing changed in ${reg}`);
      if (applied.includes('gym') && test && !changedIn.has('gym')) fails.push(`${label}: gym applied but its slot is empty`);
      // owned: EN name pointers
      if (changedIn.has('enNamePtrs')) {
        let prefix = 0;
        let shortened = 0;
        for (let k = 0; k < 113; k++) {
          const o = 0x5074ac + 4 * k;
          if (rd32(F, o) === rd32(P, o)) continue;
          const np = rd32(F, o);
          const op = rd32(P, o);
          if (np < 0x087b9100 || np >= 0x087bc000) fails.push(`${label}: name pointer ${k} -> ${H(np)} outside the speed string block`);
          const nt = readStr(F, np);
          const ot = readStr(P, op);
          if (!nt || !ot) fails.push(`${label}: name ${k}: unreadable string (${H(op)} -> ${H(np)})`);
          else if (ot.every((c, j) => nt[j] === c) && nt.length > ot.length) prefix++;
          else shortened++;
        }
        coverage.set('enNamePtrs:prefix', (coverage.get('enNamePtrs:prefix') ?? 0) + prefix);
        coverage.set('enNamePtrs:shortened', (coverage.get('enNamePtrs:shortened') ?? 0) + shortened);
        // string block: only whole records written past the last pointer target are fine; nothing else to check here
      }
      // owned: the QoL mirror literal
      const wantMirror = allowed.has('qolPool');
      if (changedIn.has('qolPool') || wantMirror) {
        const words = new Set<number>();
        for (let i = 0x113df0; i < 0x113df0 + 3600; i++) if (F[i] !== P[i]) words.add(i & ~3);
        if (words.size !== 1) fails.push(`${label}: QoL code pool: ${words.size} words changed (want exactly 1: mirror ${wantMirror})`);
        for (const w of words) {
          if (rd32(P, w) !== 0x08014576) fails.push(`${label}: QoL pool word ${H(w + GBA)} was ${H(rd32(P, w))}, not the gear-reset literal 0x08014576`);
          const nv = rd32(F, w);
          if (nv < 0x0203f000 || nv >= 0x0203f800) fails.push(`${label}: QoL pool word ${H(w + GBA)} -> ${H(nv)} outside DiamondSoul RAM`);
        }
      }
      // markers
      const restamp = core.normalizeDiamondSettings(d).restampMarkers;
      if (applied.length && restamp) {
        if (s.palette === 'symphony') {
          let r0: Any;
          try {
            r0 = await env.gen({ ...s, palette: 'vanilla' }, test);
            roms++;
          } catch (e) {
            fails.push(`${label}: palette-off counterpart threw ${(e as Error).message.slice(0, 200)}`);
            r0 = null;
          }
          if (r0) {
            const F0 = r0.rom as Uint8Array;
            if (tableOf(F0) !== tableOf(F)) fails.push(`${label}: markers differ with and without the palette mod (${tableOf(F).slice(0, 24)}.. vs ${tableOf(F0).slice(0, 24)}..)`);
            const rep = O.checksumDisplayReport(F0, fuseInput);
            if (!rep.reimplementationMatches) fails.push(`${label}: palette-off counterpart: table != combo-oracle over its final ROM`);
            // DiamondSoul's own bytes do not depend on the palette mod
            for (const reg of REGIONS) {
              if (reg.name === 'markers') continue;
              for (let i = reg.start; i < reg.end; i++) {
                if (F[i] !== F0[i] && (F[i] !== P[i] || F0[i] !== P[i])) {
                  fails.push(`${label}: ${reg.name} byte ${H(i + GBA)} differs with / without the palette mod`);
                  break;
                }
              }
            }
          }
        } else {
          const rep = O.checksumDisplayReport(F, fuseInput);
          if (!rep.reimplementationMatches) fails.push(`${label}: marker table != combo-oracle ChecksumDisplay over the final ROM`);
        }
        if (tableOf(F) === tableOf(P)) notes.push(`${label}: markers identical to the plain ROM's (collision?)`);
        const key = Buffer.from(core.canonicalDiamondBytes(d)).toString('hex') + (test ? 't' : 'p');
        const t = tableOf(F);
        for (const [k2, t2] of tables) if (k2 !== key && t2 === t) fails.push(`${label}: same marker table as another DiamondSoul setting on this baseline`);
        tables.set(key, t);
      } else if (tableOf(F) !== tableOf(P)) fails.push(`${label}: markers changed although ${applied.length ? 'restampMarkers is off' : 'nothing applied'}`);
      // determinism
      const again = await env.gen(s, test);
      roms++;
      if (sha1(again.rom) !== sha1(F)) fails.push(`${label}: not deterministic`);
      // link round trip
      const url = core.encodeShareUrl(s, 'https://aos.invalid/');
      const p = core.parseShareUrl(url, { allowDiamondTest: test });
      if (p.warnings.length) fails.push(`${label}: own link parsed with warnings: ${p.warnings.join(' | ')}`);
      if (!core.diamondSettingsEqual(p.settings.diamond, s.diamond)) fails.push(`${label}: link round trip changed the DiamondSoul settings`);
      if (p.settings.fuse.seed !== s.fuse.seed || JSON.stringify(core.normalizeFuseOptions(p.settings.fuse.options)) !== JSON.stringify(core.normalizeFuseOptions(s.fuse.options))) fails.push(`${label}: link round trip changed the Fuse settings`);
      if (!!p.settings.qol !== !!s.qol || (s.qol && !core.qolSettingsEqual(p.settings.qol!, s.qol))) fails.push(`${label}: link round trip changed the QoL settings`);
      if ((p.settings.palette ?? 'vanilla') !== (s.palette ?? 'vanilla')) fails.push(`${label}: link round trip changed the palette`);
      const url2 = core.encodeShareUrl(p.settings, 'https://aos.invalid/');
      if (url2 !== url) fails.push(`${label}: re-encoded link differs:\n      ${url}\n      ${url2}`);
      const viaLink = await env.gen({ ...p.settings, patches: { mode: 'none' } }, test);
      roms++;
      if (sha1(viaLink.rom) !== sha1(F)) fails.push(`${label}: the ROM from the parsed link differs`);
      // production reading of a test link drops the test parts only
      if (test) {
        const pp = core.parseShareUrl(url, { allowDiamondTest: false });
        // test-only mods (the gym) are dropped entirely; test-only parameters and choices of normal mods go to defaults
        const dropTestMods = (x: DiamondSettings | null | undefined) => {
          const n = core.normalizeDiamondSettings(x, { allowTest: false });
          for (const m of core.DS_MODS) if (m.testOnly) (n.mods as Any)[m.id] = core.defaultModSettings(m.id);
          return core.compactDiamondSettings(n);
        };
        const want = dropTestMods(s.diamond);
        if (JSON.stringify(dropTestMods(pp.settings.diamond)) !== JSON.stringify(want)) {
          fails.push(`${label}: production parse of the test link: ${JSON.stringify(pp.settings.diamond).slice(0, 200)} != ${JSON.stringify(want).slice(0, 200)}`);
        }
      }
    }
    env.clearFuseCache();
    console.log(`${b.id}: ${list.length} DiamondSoul combinations checked (${describe(base)})`);
  }

  console.log(`\nalloc-matrix: ${combos} combinations, ${roms} ROMs generated, Fuse runs ${env.fuseRuns()}`);
  console.log('regions written (combinations):', [...coverage.entries()].sort().map(([k, v]) => `${k}=${v}`).join(' '));
  console.log('digest of all DS ROMs:', sha1(Buffer.from(allDigests.join(','))));
  const never = REGIONS.filter((r) => !coverage.has(r.name)).map((r) => r.name);
  if (never.length) notes.push(`regions never written in this run: ${never.join(', ')}`);
  for (const n of notes) console.log('note: ' + n);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails.slice(0, 120)) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
void pick;
