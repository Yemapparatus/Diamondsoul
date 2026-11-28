// PT1 integration skeptic (settings layer, no ROM): the combined "DiamondSoul" ruleset rebuilt independently from the
// user's decisions with the generic updaters (not src/core/diamond/presets.ts), the retired items (second-round
// Balore, old Balore presets, boss speed roll, arrow-glyph tags) gone from presets yet old links still decoding with a
// warning, the new test presets, the mutual exclusions and preset matching.
// Usage: node tools/verify/pt1/run.mjs int-settings.ts [outJson]

import fs from 'node:fs';
import type { CombinedSettings, DiamondSettings, DsBoss, DsModId } from '../../../src/engines/types';
import * as core from '../../../src/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const results: { id: string; ok: boolean; detail: string }[] = [];
const check = (id: string, ok: boolean, detail = '') => {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ': ' + detail : ''}`);
};
const J = (x: unknown) => JSON.stringify(x);

/** The user's decisions (2026-10-20), typed in here from the task text, not from presets.ts. */
function expectedRuleset(): DiamondSettings {
  let d: DiamondSettings = { enabled: true };
  const on: DsModId[] = ['chaosDvd', 'chaosDesperation', 'enemySpeed', 'roomEffects', 'swarms', 'greatArmor', 'bigGolem', 'doubleHeadhunter', 'deathSickles', 'legion', 'kaizoGraham', 'juliusTwin', 'weaponPerKill'];
  for (const id of on) d = core.setDiamondModEnabled(d, id, true);
  for (const b of ['creakingSkull', 'manticore'] as DsBoss[]) {
    d = core.setDiamondBossParam(d, 'roomEffects', 'bosses', b, 'random');
    d = core.setDiamondBossParam(d, 'swarms', 'bosses', b, 'random');
  }
  for (const id of ['greatArmor', 'bigGolem', 'legion'] as DsModId[]) {
    d = core.setDiamondParam(d, id, 'swarm', 'random');
    d = core.setDiamondParam(d, id, 'roomEffect', 'random');
  }
  return core.setRestampMarkers(d, true);
}

function encodeOld(records: { code: number; payload: number[] }[], flags = 0): string {
  const out: number[] = [core.DSO_VERSION, flags];
  for (const r of records) {
    out.push(r.code);
    out.push(r.payload.length); // all payloads here are < 128 bytes
    out.push(...r.payload);
  }
  return core.encodeQolBytes(Uint8Array.from(out));
}
const zz = (n: number): number[] => {
  let x = ((n << 1) ^ (n >> 31)) >>> 0;
  const o: number[] = [];
  while (x >= 0x80) {
    o.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  o.push(x);
  return o;
};

export async function main(args: string[]): Promise<number> {
  // ---------------------------------------------------------------- 1. combined preset
  const ids = core.COMBINED_PRESETS.map((p) => p.id);
  check('combined.order', J(ids.slice(0, 4)) === J(['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul']), J(ids.slice(0, 5)));
  const P = core.combinedPreset('DiamondSoul')!;
  check('combined.exists', !!P, P?.label);
  const s = core.applyCombinedPreset('DiamondSoul');
  const iron = core.applyCombinedPreset('IronSoul');
  const fs1 = core.normalizeFuseOptions(s.fuse.options) as Record<string, string>;
  const fi = core.normalizeFuseOptions(iron.fuse.options) as Record<string, string>;
  const fuseDiff = Object.keys({ ...fs1, ...fi }).filter((k) => fs1[k] !== fi[k]);
  check('combined.fuse = IronSoul + weaponstat only', J(fuseDiff) === J(['weaponstat']) && fs1.weaponstat === 'RandomExcludeStarter', `diff ${J(fuseDiff)} weaponstat=${fs1.weaponstat}`);
  check('combined.fuse chaos=Spiral', fs1.chaos === 'Spiral', fs1.chaos);
  const weaponstatOpt = core.FUSE_OPTIONS.find((o: Any) => o.key === 'weaponstat') as Any;
  check('combined.weaponstat value is a real Fuse choice', !!weaponstatOpt?.values.some((v: Any) => v.value === 'RandomExcludeStarter'), J(weaponstatOpt?.values.map((v: Any) => v.value)));
  check('combined.qol = QoL IronSoul', J(core.normalizeQolSettings(s.qol!)) === J(core.normalizeQolSettings(core.applyQolPreset('IronSoul', null))));
  check('combined.order fuse-then-qol', s.order === 'fuse-then-qol');
  check('combined.no palette/patches', (s.palette ?? 'vanilla') === 'vanilla' && J(s.patches) === J({ mode: 'none' }), J({ pal: s.palette, p: s.patches }));

  // ---------------------------------------------------------------- 2. the ruleset, rebuilt independently
  const want = expectedRuleset();
  check('ruleset == independent rebuild', core.diamondSettingsEqual(want, s.diamond), core.diamondSettingsEqual(want, s.diamond) ? '' : `got ${J(s.diamond)}\nwant ${J(want)}`);
  const n = core.normalizeDiamondSettings(s.diamond);
  check('ruleset.restampMarkers', n.restampMarkers === true);
  const active = core.activeDiamondMods(s.diamond, { allowTest: true });
  check('ruleset.active (dev)', J(active) === J(['chaosDvd', 'chaosDesperation', 'enemySpeed', 'roomEffects', 'swarms', 'greatArmor', 'bigGolem', 'doubleHeadhunter', 'deathSickles', 'legion', 'kaizoGraham', 'juliusTwin', 'weaponPerKill']), J(active));
  check('ruleset.active (prod) same', J(core.activeDiamondMods(s.diamond, { allowTest: false })) === J(active));
  check('ruleset.not a test build', !core.diamondIsTestBuild(s.diamond));
  check('ruleset.no dsdbg', core.encodeDiamondLink(s.diamond).dsdbg === null);
  // every parameter that differs from its default, and no test-only / retired value anywhere
  const diffs: string[] = [];
  const testVals: string[] = [];
  for (const def of core.DS_MODS) {
    const m = n.mods[def.id];
    for (const p of def.params) {
      const v = m.params[p.id];
      if (J(v) !== J(core.paramDefault(p))) diffs.push(`${def.id}.${p.id}=${J(v)}`);
      if (!m.enabled) continue;
      if (p.testOnly && J(v) !== J(core.paramDefault(p))) testVals.push(`${def.id}.${p.id} (test-only param)`);
      const vals = p.kind === 'bossMap' ? Object.values(v as Record<string, string>) : p.kind === 'choice' ? [v as string] : p.kind === 'multi' ? (v as string[]) : [];
      for (const x of vals) {
        const c = (p as Any).choices.find((c: Any) => c.value === x);
        if (c?.testOnly) testVals.push(`${def.id}.${p.id}=${x} (test-only choice)`);
        if (c?.retired) testVals.push(`${def.id}.${p.id}=${x} (retired choice)`);
      }
    }
  }
  check('ruleset.no test-only/retired values', testVals.length === 0, J(testVals));
  console.log('  non-default parameters: ' + diffs.join('; '));
  // per-mod production values
  const pm = (id: DsModId) => n.mods[id].params as Record<string, Any>;
  check('ruleset.enemySpeed mild/text/no bosses', pm('enemySpeed').profile === 'mild' && pm('enemySpeed').tag === 'text' && pm('enemySpeed').includeBosses === false, J(pm('enemySpeed')));
  check('ruleset.doubleHeadhunter 100%', pm('doubleHeadhunter').copyHpPercent === 100 && pm('doubleHeadhunter').singleReward === true, J(pm('doubleHeadhunter')));
  check('ruleset.deathSickles hard (current default)', pm('deathSickles').level === 'hard' && core.dsMod('deathSickles')!.params[0]!.default === 'hard');
  check('ruleset.kaizo final +25', pm('kaizoGraham').variant === 'final' && pm('kaizoGraham').finalSpeed === '25', J(pm('kaizoGraham')));
  check('ruleset.julius twin 500 at 500', pm('juliusTwin').mode === 'twin' && pm('juliusTwin').twinHp === 500 && pm('juliusTwin').threshold === 500, J(pm('juliusTwin')));
  check('ruleset.grahamSpeed off', !n.mods.grahamSpeed.enabled);
  // the five bosses: random swarm (never "off") and random windy-or-bouncy (never "off", never "both")
  const view = core.arenaView(s.diamond);
  const five = ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'legion'];
  for (const v of view) {
    if (five.includes(v.boss)) check(`ruleset.arena ${v.boss}`, v.roomEffect === 'random' && v.swarm?.kind === 'random', `${v.roomEffect}/${v.swarm?.kind}`);
    else check(`ruleset.arena ${v.boss} none`, v.roomEffect === 'off' && v.swarm === null, `${v.roomEffect}/${J(v.swarm)}`);
  }
  // registry meaning of 'random': windy or bouncy only; swarm 'random' = one of the kinds
  const reChoice = (core.dsMod('roomEffects')!.params[0] as Any).choices.find((c: Any) => c.value === 'random');
  check('registry.roomEffect random = windy or bouncy', /windy or bouncy/i.test(reChoice?.label ?? ''), reChoice?.label);

  // ---------------------------------------------------------------- 3. matching
  check('match.DiamondSoul', core.matchCombinedPreset(s)?.id === 'DiamondSoul');
  check('match.only DiamondSoul', J(core.matchingCombinedPresets(s).map((p) => p.id)) === J(['DiamondSoul']));
  const withDeath = { ...s, diamond: core.setDiamondModEnabled(s.diamond, 'deathPhase2Double', true) };
  check('match.ruleset + Death double = custom', core.matchCombinedPreset(withDeath) === null);
  const withDbt = { ...s, diamond: core.setDiamondModEnabled(s.diamond, 'doubleBaloreTogether', true) };
  check('match.ruleset + stacked Balore = custom', core.matchCombinedPreset(withDbt) === null);
  // the old earlier play-test set ("DiamondSoul (test)") is not the ruleset
  check('match.test set != ruleset', !core.isDiamondRuleset(core.applyDiamondPreset('test')));

  // ---------------------------------------------------------------- 4. DiamondSoul card presets
  const dp = core.DIAMOND_PRESETS.map((p) => ({ id: p.id, label: p.label, dev: p.devOnly, gym: !!p.setsGym }));
  console.log('  DS presets: ' + dp.map((p) => `${p.id}${p.dev ? '(dev)' : ''}${p.gym ? '[gym]' : ''}`).join(', '));
  const goneIds = ['test-double-balore', 'test-double-balore-together', 'test-double-balore-both', 'test-double-balore-at-once'];
  check('presets.old Balore presets removed', !core.DIAMOND_PRESETS.some((p) => goneIds.includes(p.id) || /both at once|second round/i.test(p.label)), J(dp.filter((p) => /balore/i.test(p.id + p.label))));
  check('presets.public = off + ruleset', J(core.DIAMOND_PRESETS.filter((p) => !p.devOnly).map((p) => p.id)) === J(['off', 'ruleset']));
  for (const p of core.DIAMOND_PRESETS) {
    const ps = p.settings();
    const nn = core.normalizeDiamondSettings(ps);
    const es = nn.mods.enemySpeed.params as Record<string, Any>;
    const dbt = nn.mods.doubleBaloreTogether.params as Record<string, Any>;
    // raw (pre-normalization) values: a preset must not ask for a retired thing at all
    const raw = J(ps);
    const bad = [
      ps.mods?.doubleBalore?.enabled ? 'doubleBalore on' : '',
      /"glyph"/.test(raw) ? 'glyph tag' : '',
      /"includeBosses":true/.test(raw) ? 'includeBosses' : '',
      /"placement":"(mirrored|offset)"/.test(raw) || /"mirror":true/.test(J(ps.mods?.doubleBaloreTogether ?? {})) ? 'retired dbt placement' : '',
      es.tag !== 'text' && nn.mods.enemySpeed.enabled ? 'tag ' + es.tag : '',
      dbt.placement !== 'stacked' ? 'placement ' + dbt.placement : '',
    ].filter(Boolean);
    check(`presets.${p.id} has no retired item`, bad.length === 0, J(bad));
  }
  const tp = (id: string) => core.diamondPreset(id);
  const act = (id: string) => core.activeDiamondMods(tp(id)!.settings(), { allowTest: true });
  check('presets.test-death-phase2-double', !!tp('test-death-phase2-double') && J(act('test-death-phase2-double')) === J(['deathSickles', 'deathPhase2Double', 'gym']), J(tp('test-death-phase2-double') && act('test-death-phase2-double')));
  check('presets.test-death-phase2-speed', !!tp('test-death-phase2-speed') && J(act('test-death-phase2-speed')) === J(['deathSickles', 'deathPhase2Speed', 'gym']), J(tp('test-death-phase2-speed') && act('test-death-phase2-speed')));
  check('presets.test-double-balore-stacked', !!tp('test-double-balore-stacked') && J(act('test-double-balore-stacked')) === J(['doubleBaloreTogether', 'gym']), J(tp('test-double-balore-stacked') && act('test-double-balore-stacked')));
  check('presets.test-kaizo-graham', !!tp('test-kaizo-graham') && J(act('test-kaizo-graham')) === J(['kaizoGraham', 'gym']), J(tp('test-kaizo-graham') && act('test-kaizo-graham')));
  for (const id of ['test-death-phase2-double', 'test-death-phase2-speed', 'test-double-balore-stacked']) {
    const nn = core.normalizeDiamondSettings(tp(id)!.settings());
    const g = nn.mods.gym.params as Record<string, Any>;
    const target = id.includes('death') ? 'death' : 'balore';
    check(`presets.${id} gym`, tp(id)!.devOnly && tp(id)!.setsGym === true && g.autoTarget === target && g.loadout === 'mid', J(g));
    const pp = id === 'test-double-balore-stacked' ? nn.mods.doubleBaloreTogether.params : id.endsWith('double') ? nn.mods.deathPhase2Double.params : nn.mods.deathPhase2Speed.params;
    console.log(`  ${id} params: ${J(pp)}`);
  }
  check('presets.death double copy 100%', (core.normalizeDiamondSettings(tp('test-death-phase2-double')!.settings()).mods.deathPhase2Double.params as Any).copyHpPercent === 100);
  check('presets.death speed 25%', (core.normalizeDiamondSettings(tp('test-death-phase2-speed')!.settings()).mods.deathPhase2Speed.params as Any).percent === '25');
  check('presets.stacked Balore 100%', (core.normalizeDiamondSettings(tp('test-double-balore-stacked')!.settings()).mods.doubleBaloreTogether.params as Any).copyHpPercent === 100);
  // the preset matching of each test preset round-trips
  for (const p of core.DIAMOND_PRESETS) check(`presets.${p.id} matches itself`, core.matchDiamondPreset(core.applyDiamondPreset(p.id))?.id === p.id, core.matchDiamondPreset(core.applyDiamondPreset(p.id))?.id ?? 'null');

  // ---------------------------------------------------------------- 5. retired: never on, by any updater
  let d: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, 'doubleBalore', true);
  check('retired.doubleBalore cannot be switched on', !core.activeDiamondMods(d).includes('doubleBalore') && !core.normalizeDiamondSettings(d).mods.doubleBalore.enabled);
  d = core.setDiamondParam({ enabled: true }, 'doubleBaloreTogether', 'placement', 'mirrored');
  check('retired.placement cannot be set', (core.normalizeDiamondSettings(d).mods.doubleBaloreTogether.params as Any).placement === 'stacked');
  d = core.setDiamondParam({ enabled: true }, 'enemySpeed', 'includeBosses', true);
  check('retired.includeBosses cannot be set', (core.normalizeDiamondSettings(d).mods.enemySpeed.params as Any).includeBosses === false);
  d = core.setDiamondParam({ enabled: true }, 'enemySpeed', 'tag', 'glyph');
  check('retired.glyph cannot be set', (core.normalizeDiamondSettings(d).mods.enemySpeed.params as Any).tag === 'text');

  // ---------------------------------------------------------------- 6. old links (bytes crafted from the codec layout)
  const base = core.applyCombinedPreset('IronSoul');
  const baseUrl = core.encodeShareUrl({ ...base, diamond: { enabled: true } }, 'http://localhost:5180/');
  const urlWith = (dso: string, dsdbg?: string) => baseUrl.replace('&ds=1', `&ds=1&dso=${dso}${dsdbg ? `&dsdbg=${dsdbg}` : ''}`);
  const cases: { name: string; dso: string; dsdbg?: string; expect: (r: Any, dev: boolean) => string[] }[] = [
    {
      name: 'second-round Balore on (code 17, hp 100)',
      dso: encodeOld([{ code: 17, payload: [1, ...zz(100)] }]),
      expect: (r) => [
        r.warnings.some((w: string) => /made before a DiamondSoul change: Double Balore \(second round\) was retired/.test(w)) ? '' : 'no retired warning',
        core.normalizeDiamondSettings(r.settings.diamond).mods.doubleBalore.enabled ? 'doubleBalore on' : '',
      ],
    },
    {
      name: 'Double Balore side by side + mirror (code 18: hp 70, placement mirrored, mirror on, throttle off)',
      dso: encodeOld([{ code: 18, payload: [1, ...zz(70), 0, 1, 3] }]),
      expect: (r) => {
        const m = core.normalizeDiamondSettings(r.settings.diamond).mods.doubleBaloreTogether;
        const ws = r.warnings.filter((w: string) => /exactly on top of the first/.test(w));
        return [
          ws.length === 1 ? '' : `warnings ${J(r.warnings)}`,
          m.enabled ? '' : 'stacked mod off',
          (m.params as Any).placement === 'stacked' && (m.params as Any).mirror === false ? '' : 'placement ' + J(m.params),
          (m.params as Any).copyHpPercent === 70 ? '' : 'hp share lost ' + J(m.params),
        ];
      },
    },
    {
      name: 'Double Balore offset placement (code 18 placement 1)',
      dso: encodeOld([{ code: 18, payload: [1, ...zz(100), 1, 0, 3] }]),
      expect: (r) => [r.warnings.some((w: string) => /exactly on top of the first/.test(w)) ? '' : 'no warning ' + J(r.warnings)],
    },
    {
      name: 'speed roll with bosses + arrow glyphs (code 3: mild, includeBosses on, budget 12, glyph)',
      dso: encodeOld([{ code: 3, payload: [1, 0, 1, ...zz(12), 1] }]),
      expect: (r) => {
        const m = core.normalizeDiamondSettings(r.settings.diamond).mods.enemySpeed;
        return [
          r.warnings.some((w: string) => /"bosses are rolled too" switch is retired/.test(w)) ? '' : 'no includeBosses warning',
          r.warnings.some((w: string) => /arrow glyphs are retired/.test(w)) ? '' : 'no glyph warning',
          m.enabled && (m.params as Any).tag === 'text' && (m.params as Any).includeBosses === false ? '' : 'params ' + J(m.params),
        ];
      },
    },
    {
      name: 'Julius twinShare link (code 13: mode twinShare) keeps its mode, no warning',
      dso: encodeOld([{ code: 13, payload: [1, 2, ...zz(500), ...zz(500), ...zz(100)] }]),
      expect: (r) => {
        const m = core.normalizeDiamondSettings(r.settings.diamond).mods.juliusTwin;
        return [(m.params as Any).mode === 'twinShare' ? '' : 'mode ' + (m.params as Any).mode, r.warnings.length === 0 ? '' : J(r.warnings)];
      },
    },
    {
      name: 'old "Test: Double Balore" (second round + gym in dsdbg)',
      dso: encodeOld([{ code: 17, payload: [1, ...zz(100)] }]),
      dsdbg: encodeOld([{ code: 15, payload: [1, 1 + core.DS_BOSS_IDS.indexOf('balore' as DsBoss), 3, 0, 1] }]),
      expect: (r, dev) => [
        r.warnings.some((w: string) => /second round\) was retired/.test(w)) ? '' : 'no retired warning',
        dev ? '' : r.warnings.some((w: string) => /test-build link/.test(w)) ? '' : 'no dsdbg warning',
        core.activeDiamondMods(r.settings.diamond, { allowTest: true }).includes('doubleBalore') ? 'doubleBalore active' : '',
      ],
    },
  ];
  for (const c of cases) {
    for (const dev of [false, true]) {
      const url = urlWith(c.dso, c.dsdbg);
      const r = core.parseShareUrl(url, { allowDiamondTest: dev });
      const errs = c.expect(r, dev).filter(Boolean);
      check(`oldlink.${dev ? 'dev' : 'prod'}: ${c.name}`, r.kind === 'combined' && errs.length === 0, errs.join('; ') + (errs.length ? ` | warnings ${J(r.warnings)}` : ` | warnings ${r.warnings.length}`));
    }
  }

  // ---------------------------------------------------------------- 7. exclusions
  let x: DiamondSettings = core.setDiamondModEnabled(core.setDiamondModEnabled({ enabled: true }, 'kaizoGraham', true), 'grahamSpeed', true);
  check('excl.Kaizo excludes Graham +Speed', !core.activeDiamondMods(x).includes('grahamSpeed') && core.activeDiamondMods(x).includes('kaizoGraham'));
  const lk = urlWith(encodeOld([{ code: 12, payload: [1, 1] }, { code: 16, payload: [1, 0, 0] }]));
  const rl = core.parseShareUrl(lk, { allowDiamondTest: false });
  check('excl.link with both warns', rl.warnings.some((w: string) => /never combined/.test(w)) && !core.normalizeDiamondSettings(rl.settings.diamond).mods.grahamSpeed.enabled, J(rl.warnings));
  x = core.setDiamondModEnabled(core.setDiamondModEnabled({ enabled: true }, 'deathPhase2Double', true), 'deathPhase2Speed', true);
  check('excl.Death double + speed combine', J(core.activeDiamondMods(x)) === J(['deathPhase2Double', 'deathPhase2Speed']));
  x = core.setDiamondModEnabled(core.setDiamondModEnabled({ enabled: true }, 'doubleBaloreTogether', true), 'balore', true);
  check('excl.stacked Balore + Balore challenge combine', J(core.activeDiamondMods(x)) === J(['balore', 'doubleBaloreTogether']));
  x = core.setDiamondModEnabled(core.setDiamondModEnabled({ enabled: true }, 'deathPhase2Double', true), 'doubleHeadhunter', true);
  check('excl.Death double + Double Headhunter combine (uid 0x3E, different rooms)', J(core.activeDiamondMods(x)) === J(['doubleHeadhunter', 'deathPhase2Double']));
  // ruleset + every test switch: what an experimenter would build
  x = s.diamond!;
  for (const id of ['deathPhase2Double', 'deathPhase2Speed', 'doubleBaloreTogether', 'balore', 'grahamSpeed'] as DsModId[]) x = core.setDiamondModEnabled(x, id, true);
  const ax = core.activeDiamondMods(x);
  check('excl.ruleset + all test switches', !ax.includes('grahamSpeed') && ['deathPhase2Double', 'deathPhase2Speed', 'doubleBaloreTogether', 'balore'].every((m) => ax.includes(m as DsModId)), J(ax));

  // ---------------------------------------------------------------- 8. registry hygiene for the feedback items
  const es = core.dsMod('enemySpeed')!;
  check('registry.enemySpeed summary ranges', /115-125%/.test(es.summary) && /50-75%/.test(es.summary), es.summary);
  check('registry.no ++Sp/--Sp text', !/\+\+Sp|--Sp/.test(J(core.DS_MODS)), '');
  const codes = core.DS_MODS.map((m) => m.code);
  check('registry.codes unique', new Set(codes).size === codes.length, J(codes));
  check('registry.retired mods', J(core.DS_MODS.filter((m) => m.retired).map((m) => m.id)) === J(['doubleBalore']));

  const fails = results.filter((r) => !r.ok);
  if (args[0]) fs.writeFileSync(args[0], JSON.stringify({ results, nonDefault: diffs }, null, 1));
  console.log(`\n${results.length - fails.length}/${results.length} passed`);
  return fails.length ? 1 : 0;
}
