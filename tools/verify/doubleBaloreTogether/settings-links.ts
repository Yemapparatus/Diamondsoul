// Verifier (Double Balore (both at once)): mutual exclusion with Double Balore (second round) in every settings path,
// and the link codec of the new mod's parameters. No ROM needed.
// Usage: node tools/verify/doubleBaloreTogether/run.mjs settings-links.ts

import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const T = 'doubleBaloreTogether' as Any;
const R = 'doubleBalore' as Any;
const BASE = 'https://aos.invalid/app/';

export async function main(): Promise<number> {
  const fails: string[] = [];
  const ok: string[] = [];
  const check = (cond: boolean, what: string) => (cond ? ok.push(what) : fails.push(what));

  // ---------------------------------------------------------------- registry
  const def = core.dsMod(T)!;
  check(!!def, 'registry entry exists');
  check(def.code === 18 && core.DS_MODS.filter((m) => m.code === 18).length === 1, 'code 18, unique');
  check(core.DS_MODS.every((m, i) => core.DS_MODS.findIndex((x) => x.code === m.code) === i), 'all codes unique');
  check(def.experimental === true && def.group === 'bosses' && !def.testOnly, 'experimental, bosses group, not test-only');
  check(JSON.stringify(def.gymTargets) === '["balore"]', 'gym target balore');
  check(JSON.stringify(def.params.map((p) => p.id)) === '["copyHpPercent","placement","mirror","throttle"]', 'param order');
  const pd = Object.fromEntries(def.params.map((p) => [p.id, p])) as Any;
  check(pd.copyHpPercent.default === 70 && pd.copyHpPercent.min === 10 && pd.copyHpPercent.max === 100 && pd.copyHpPercent.step === 5, 'copyHpPercent 70 (10..100 step 5)');
  check(pd.placement.default === 'mirrored' && JSON.stringify(pd.placement.choices.map((c: Any) => c.value)) === '["mirrored","offset"]', 'placement mirrored/offset');
  check(pd.mirror.default === true, 'mirror default on');
  check(pd.throttle.default === 'normal' && JSON.stringify(pd.throttle.choices.map((c: Any) => c.value)) === '["normal","light","strict","off"]', 'throttle normal/light/strict/off');
  check(def.params.every((p: Any) => !p.testOnly && !(p.choices ?? []).some((c: Any) => c.testOnly)), 'no test-only param/choice (production can set every parameter)');
  check(JSON.stringify(def.excludedBy?.map((x) => x.by)) === '["doubleBalore"]', 'excludedBy doubleBalore');
  check(!core.dsMod(R)!.excludedBy, 'second round itself has no exclusion (one-directional)');
  check(core.dsModStatus(T).implemented && core.dsModStatus(T).status === 'emulator-smoke', 'status implemented / emulator-smoke');
  const item11 = core.DS_LIST_ITEMS.find((x) => x.item === 11)!;
  check(!item11.mods.includes(T), 'DS_LIST_ITEMS item 11 does not list the new mod (implementer: left unchanged)');
  // second-round entry unchanged (compare key fields with what its tests/docs say)
  const r = core.dsMod(R)!;
  check(r.code === 17 && r.title === 'Double Balore (second round)' && r.params.length === 1 && (r.params[0] as Any).default === 50, 'second-round entry unchanged (code 17, hpPercent 50)');

  // ---------------------------------------------------------------- normalization / active
  const both: DiamondSettings = { enabled: true, mods: { [R]: { enabled: true }, [T]: { enabled: true } } as Any };
  const n = core.normalizeDiamondSettings(both);
  check(n.mods[R as 'doubleBalore'].enabled && !(n.mods as Any)[T].enabled, 'normalize: both on -> second round only');
  check(JSON.stringify(core.activeDiamondMods(both)) === '["doubleBalore"]', 'activeDiamondMods: both on -> [doubleBalore]');
  check(JSON.stringify(core.activeDiamondMods(both, { allowTest: false, implementedOnly: true })) === '["doubleBalore"]', 'activeDiamondMods prod: both on -> [doubleBalore]');
  check(core.diamondModExcluder(both, T)?.by === 'doubleBalore', 'diamondModExcluder names doubleBalore');
  check(core.diamondModExcluder(both, R) === null, 'second round has no excluder');
  const onlyT: DiamondSettings = { enabled: true, mods: { [T]: { enabled: true } } as Any };
  check(JSON.stringify(core.activeDiamondMods(onlyT)) === '["doubleBaloreTogether"]', 'together alone is active');
  check(core.diamondChangesRom(onlyT), 'together alone changes the ROM');
  check(!core.diamondChangesRom({ enabled: true, mods: { [T]: { enabled: false, params: { copyHpPercent: 30, placement: 'offset', mirror: false, throttle: 'off' } } } as Any }), 'together off with params: no ROM change');
  // updater sequences (the card's dispatch path)
  let s: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, T, true);
  check(JSON.stringify(core.activeDiamondMods(s)) === '["doubleBaloreTogether"]', 'UI: switch together on');
  s = core.setDiamondModEnabled(s, R, true);
  check(JSON.stringify(core.activeDiamondMods(s)) === '["doubleBalore"]', 'UI: then second round on -> second round only');
  const sumBoth = core.diamondSummary(s);
  check(!/both at once/.test(sumBoth), `summary with both switched: "${sumBoth}" does not name both at once`);
  s = core.setDiamondModEnabled(s, R, false);
  // informational: like Kaizo Graham / Graham always faster, the excluded switch is dropped (not remembered)
  ok.push(`UI: second round off again -> active ${JSON.stringify(core.activeDiamondMods(s))} (info: the excluded switch is ${core.activeDiamondMods(s).includes(T) ? 'remembered' : 'dropped'})`);
  // params set while excluded
  let s2: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, R, true);
  s2 = core.setDiamondParam(s2, T, 'throttle', 'strict');
  check((core.normalizeDiamondSettings(s2).mods as Any)[T].params.throttle === 'strict' && JSON.stringify(core.activeDiamondMods(s2)) === '["doubleBalore"]', 'param of excluded mod kept, mod inactive');
  // arena view: Balore effect owner stays the balore challenge
  const av = core.arenaView({ enabled: true, mods: { balore: { enabled: true, params: { roomEffect: 'windy' } }, [T]: { enabled: true } } as Any }).find((x) => x.boss === 'balore')!;
  check(av.effectOwner === 'balore' && av.roomEffect === 'windy' && av.swarm === null, 'arenaView: balore windy owned by the balore challenge, no swarm');
  check(!core.dsMod('balore')!.params.some((p) => p.id === 'swarm'), 'balore challenge has no swarm parameter');

  // ---------------------------------------------------------------- codec round trips of every parameter combination
  let combos = 0;
  for (let pct = 10; pct <= 100; pct += 5)
    for (const placement of ['mirrored', 'offset'])
      for (const mirror of [true, false])
        for (const throttle of ['normal', 'light', 'strict', 'off'])
          for (const enabled of [true, false]) {
            combos++;
            const d: DiamondSettings = { enabled: true, mods: { [T]: { enabled, params: { copyHpPercent: pct, placement, mirror, throttle } } } as Any };
            const link = core.encodeDiamondLink(d);
            for (const allowTest of [true, false]) {
              const back = core.decodeDiamondLink({ ds: '1', dso: link.dso, dsdbg: link.dsdbg }, { allowTest });
              if (back.warnings.length) fails.push(`codec ${pct}/${placement}/${mirror}/${throttle}/${enabled} allowTest=${allowTest}: warnings ${back.warnings.join(' | ')}`);
              if (!core.diamondSettingsEqual(back.settings, d)) fails.push(`codec ${pct}/${placement}/${mirror}/${throttle}/${enabled} allowTest=${allowTest}: changed`);
            }
            // full share URL
            const cs: CombinedSettings = { ...core.applyCombinedPreset('CopperSoul2026'), diamond: d };
            const url = core.encodeShareUrl(cs, BASE);
            const p = core.parseShareUrl(url, { allowDiamondTest: false });
            if (!core.diamondSettingsEqual(p.settings.diamond, d)) fails.push(`share URL ${pct}/${placement}/${mirror}/${throttle}/${enabled}: changed`);
            if (core.encodeShareUrl(p.settings, BASE) !== url) fails.push(`share URL ${pct}/${placement}/${mirror}/${throttle}/${enabled}: re-encode differs`);
          }
  ok.push(`codec: ${combos} combinations x dev/prod round-trip`);
  // normalization of odd ints
  const norm = (v: unknown) => (core.normalizeDiamondSettings({ enabled: true, mods: { [T]: { enabled: true, params: { copyHpPercent: v } } } as Any }).mods as Any)[T].params.copyHpPercent;
  check(norm(72) === 70 && norm(73) === 75 && norm(0) === 10 && norm(150) === 100 && norm(-5) === 10 && norm('x') === 70 && norm(NaN) === 70, 'copyHpPercent normalization (step / clamp / junk)');
  const normC = (k: string, v: unknown) => (core.normalizeDiamondSettings({ enabled: true, mods: { [T]: { enabled: true, params: { [k]: v } } } as Any }).mods as Any)[T].params[k];
  check(normC('placement', 'bogus') === 'mirrored' && normC('throttle', 'bogus') === 'normal' && normC('mirror', 'yes') === true, 'choice/bool junk -> defaults');

  // links with both on: the record of each written by hand
  const bytesOf = (records: number[][]) => Uint8Array.from([core.DSO_VERSION, 0, ...records.flat()]);
  const encode = (b: Uint8Array) => {
    // QoL byte codec: "0" + base64url
    let bin = '';
    for (const x of b) bin += String.fromCharCode(x);
    return '0' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  // together record: [18, len, flags, pct zigzag varint, placement idx, mirror, throttle idx]
  const varint = (v: number) => {
    const out: number[] = [];
    let x = v >>> 0;
    while (x >= 0x80) {
      out.push((x & 0x7f) | 0x80);
      x >>>= 7;
    }
    out.push(x);
    return out;
  };
  const rec = (code: number, payload: number[]) => [code, ...varint(payload.length), ...payload];
  const recT = (on: number, pct = 70, pl = 0, mi = 1, th = 0) => rec(18, [on, ...varint(pct * 2), pl, mi, th]);
  const recR = (on: number, pct = 50) => rec(17, [on, ...varint(pct * 2)]);
  const handBoth = encode(bytesOf([recR(1), recT(1)]));
  for (const allowTest of [true, false]) {
    const d = core.decodeDiamondLink({ ds: '1', dso: handBoth, dsdbg: null }, { allowTest });
    check(JSON.stringify(core.activeDiamondMods(d.settings)) === '["doubleBalore"]', `hand-made link with both (allowTest=${allowTest}) -> second round only`);
    check(d.warnings.some((w) => /Double Balore \(second round\)/.test(w) && /Double Balore \(both at once\)/.test(w) && /never combined/.test(w)), `hand-made link with both warns naming both (allowTest=${allowTest}): ${d.warnings.join(' | ')}`);
  }
  // order of records reversed
  const handBoth2 = encode(bytesOf([recT(1), recR(1)]));
  check(JSON.stringify(core.activeDiamondMods(core.decodeDiamondLink({ ds: '1', dso: handBoth2, dsdbg: null }).settings)) === '["doubleBalore"]', 'hand-made link, reversed record order -> second round only');
  // together record decodes params correctly
  const handT = encode(bytesOf([recT(1, 35, 1, 0, 3)]));
  const dT = core.decodeDiamondLink({ ds: '1', dso: handT, dsdbg: null });
  const pT = (core.normalizeDiamondSettings(dT.settings).mods as Any)[T].params;
  check(dT.warnings.length === 0 && pT.copyHpPercent === 35 && pT.placement === 'offset' && pT.mirror === false && pT.throttle === 'off', `hand-made together record decodes (35 / offset / no mirror / off): ${JSON.stringify(pT)} ${dT.warnings.join('|')}`);
  // old link (second round only, made before the new mod existed) decodes unchanged
  const old = encode(bytesOf([recR(1, 60)]));
  const dOld = core.decodeDiamondLink({ ds: '1', dso: old, dsdbg: null });
  check(dOld.warnings.length === 0 && JSON.stringify(core.activeDiamondMods(dOld.settings)) === '["doubleBalore"]' && (core.normalizeDiamondSettings(dOld.settings).mods as Any)[R].params.hpPercent === 60, 'old second-round link decodes unchanged');
  // the link bytes for second-round-only settings did not change with the new mod (no record for the together mod)
  const lb = core.diamondLinkBytes({ enabled: true, mods: { [R]: { enabled: true } } as Any }).dso!;
  check(Array.from(lb).join(',') === [core.DSO_VERSION, 0, ...recR(1, 50)].join(','), `second-round-only link bytes unchanged: ${Array.from(lb).join(',')}`);
  // an older build (simulated: code 18 unknown) would skip the record with a "newer" warning: check the payload length is self-delimiting
  const recLen = recT(1, 100, 1, 0, 3);
  check(recLen[1] === recLen.length - 2, 'together record length byte is self-delimiting');
  // link with both on made through the normal encoder: the together record says off
  const enc = core.diamondLinkBytes(both).dso!;
  const dEnc = core.decodeDiamondLink({ ds: '1', dso: core.encodeDiamondLink(both).dso, dsdbg: null });
  check(dEnc.warnings.length === 0 && JSON.stringify(core.activeDiamondMods(dEnc.settings)) === '["doubleBalore"]', `encoder with both switched on writes the together switch off (bytes ${Array.from(enc).join(',')})`);
  // the settings hash of second-round only == both switched on (together contributes nothing while excluded, default params)
  check(core.diamondSettingsHash(both) === core.diamondSettingsHash({ enabled: true, mods: { [R]: { enabled: true } } as Any }), 'settings hash: both switched on == second round alone');

  // ---------------------------------------------------------------- presets
  for (const p of core.DIAMOND_PRESETS) {
    const st = p.settings();
    const act = core.activeDiamondMods(st);
    const raw = core.normalizeDiamondSettings(st);
    if (raw.mods[R as 'doubleBalore'].enabled && (raw.mods as Any)[T].enabled) fails.push(`preset ${p.id}: both switched on`);
    if (act.includes(R) && act.includes(T)) fails.push(`preset ${p.id}: both active`);
  }
  ok.push(`presets: ${core.DIAMOND_PRESETS.length} never have both`);
  const tp = core.diamondPreset('test-double-balore-together');
  check(!!tp && tp.devOnly && tp.setsGym === true, 'test preset exists, dev-only, sets the gym');
  if (tp) {
    const st = tp.settings();
    const nn = core.normalizeDiamondSettings(st);
    check(JSON.stringify(core.activeDiamondMods(st)) === '["doubleBaloreTogether","gym"]', `test preset active: ${JSON.stringify(core.activeDiamondMods(st))}`);
    check((nn.mods as Any).gym.params.autoTarget === 'balore' && (nn.mods as Any).gym.params.loadout === 'mid', 'test preset gym: balore / mid');
    const tpar = (nn.mods as Any)[T].params;
    check(tpar.copyHpPercent === 70 && tpar.placement === 'mirrored' && tpar.mirror === true && tpar.throttle === 'normal', 'test preset: default params (70 / mirrored / mirror / normal)');
    check(!(nn.mods as Any).balore.enabled && !(nn.mods as Any)[R].enabled, 'test preset: balore challenge and second round off');
    // applying it on top of a state with the second round on
    const applied = core.applyDiamondPreset('test-double-balore-together', { enabled: true, mods: { [R]: { enabled: true }, gym: { enabled: true } } as Any });
    check(JSON.stringify(core.activeDiamondMods(applied)) === '["doubleBaloreTogether","gym"]', 'applying the preset over second-round state turns the second round off');
    check(core.matchDiamondPreset(applied)?.id === 'test-double-balore-together', 'matchDiamondPreset recognises it');
    check(core.matchDiamondPreset(core.applyDiamondPreset('test-double-balore'))?.id === 'test-double-balore', 'second-round test preset still matches itself');
    // the test preset's link: production parse drops the gym only
    const cs: CombinedSettings = { ...core.applyCombinedPreset('CopperSoul2026'), diamond: st };
    const pp = core.parseShareUrl(core.encodeShareUrl(cs, BASE), { allowDiamondTest: false });
    check(JSON.stringify(core.activeDiamondMods(pp.settings.diamond)) === '["doubleBaloreTogether"]', 'test preset link in a production reader: together only');
  }
  // combined presets keep DiamondSoul off
  for (const cp of core.COMBINED_PRESETS) {
    const st = core.applyCombinedPreset(cp.id);
    if (core.activeDiamondMods(st.diamond).length) fails.push(`combined preset ${cp.id} has DiamondSoul mods on`);
  }
  ok.push('combined presets keep DiamondSoul off');

  console.log(`OK (${ok.length}):\n  ` + ok.join('\n  '));
  console.log(`FAIL (${fails.length}):\n  ` + fails.slice(0, 60).join('\n  '));
  return fails.length ? 1 : 0;
}
