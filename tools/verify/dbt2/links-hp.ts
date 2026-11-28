// Verifier (integration & docs skeptic, 2026-10-19 "every copy at 100 % HP" + "both second phases at the game's rate"):
// registry defaults and parameter order, OLD links (hand-built bytes as the previous registry encoded them: 70 / 50 /
// fixed-500 twin / throttle normal) decoded by today's codec in dev and production, new round trips, the exclusion
// between the two Double Balore switches in every settings path, and the presets. No ROM needed.
// Usage: node tools/verify/dbt2/run.mjs links-hp.ts

import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const zig = (n: number) => ((n << 1) ^ (n >> 31)) >>> 0;
function varint(out: number[], v: number) {
  let x = v >>> 0;
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
}
/** One record as the codec writes it: [code][len][flags, ...params]. */
function rec(code: number, on: boolean, params: number[]): number[] {
  const payload = [on ? 1 : 0, ...params];
  const out = [code];
  varint(out, payload.length);
  return [...out, ...payload];
}
const int = (n: number) => {
  const o: number[] = [];
  varint(o, zig(n));
  return o;
};
const dso = (...records: number[][]) => core.encodeQolBytes(Uint8Array.from([1, 0, ...records.flat()]));

export async function main(): Promise<number> {
  const fails: string[] = [];
  const ok: string[] = [];
  const info: string[] = [];
  const check = (cond: boolean, what: string) => (cond ? ok.push(what) : fails.push(what));
  const P = (mod: string) => Object.fromEntries(core.dsMod(mod as Any)!.params.map((p) => [p.id, p])) as Any;

  // ------------------------------------------------------------------ registry
  const hh = P('doubleHeadhunter');
  check(JSON.stringify(core.dsMod('doubleHeadhunter')!.params.map((p) => p.id)) === '["copyHpPercent","appear","singleReward"]', 'Headhunter param order unchanged');
  check(hh.copyHpPercent.default === 100 && hh.copyHpPercent.min === 10 && hh.copyHpPercent.max === 100, 'Headhunter copyHpPercent default 100 (10..100)');
  const db = P('doubleBalore');
  check(JSON.stringify(core.dsMod('doubleBalore')!.params.map((p) => p.id)) === '["hpPercent"]', 'second round param order unchanged');
  check(db.hpPercent.default === 100 && db.hpPercent.min === 10 && db.hpPercent.max === 100, 'second round hpPercent default 100');
  const dbt = P('doubleBaloreTogether');
  check(JSON.stringify(core.dsMod('doubleBaloreTogether')!.params.map((p) => p.id)) === '["copyHpPercent","placement","mirror","throttle"]', 'both-at-once param order unchanged');
  check(dbt.copyHpPercent.default === 100, 'both-at-once copyHpPercent default 100');
  check(dbt.throttle.default === 'off' && dbt.throttle.testOnly === true, 'throttle: default off, test-only');
  check(JSON.stringify(dbt.throttle.choices.map((c: Any) => c.value)) === '["normal","light","strict","off"]', 'throttle choice order unchanged (old links decode)');
  check(dbt.placement.default === 'mirrored' && dbt.mirror.default === true, 'placement mirrored + mirror on by default');
  const jt = P('juliusTwin');
  check(JSON.stringify(core.dsMod('juliusTwin')!.params.map((p) => p.id)) === '["mode","threshold","twinHp","twinHpPercent"]', 'Julius params: twinHpPercent appended');
  check(JSON.stringify(jt.mode.choices.map((c: Any) => c.value)) === '["twin","refill","twinShare"]', 'Julius mode: twinShare appended');
  check(jt.mode.default === 'twinShare' && jt.twinHpPercent.default === 100 && jt.twinHp.default === 500 && jt.threshold.default === 500, 'Julius defaults twinShare / 100 % / fixed 500 / threshold 500');
  const excl = core.DS_MODS.filter((m) => (m.excludedBy ?? []).length).map((m) => `${m.id}<-${m.excludedBy!.map((x) => x.by).join('+')}`);
  check(JSON.stringify(excl) === '["doubleBaloreTogether<-doubleBalore","grahamSpeed<-kaizoGraham"]', `exclusions: ${JSON.stringify(excl)}`);

  // ------------------------------------------------------------------ old links (hand-built with the previous defaults)
  const decode = (d: string, allowTest: boolean) => core.decodeDiamondLink({ ds: '1', dso: d, dsdbg: null }, { allowTest });
  const N = (s: DiamondSettings | null) => core.normalizeDiamondSettings(s).mods as Any;
  const oldHH = dso(rec(8, true, [...int(70), 0, 1]));
  const oldDB = dso(rec(17, true, [...int(50)]));
  const oldJT = dso(rec(13, true, [0, ...int(500), ...int(500)]));
  const oldJTrefill = dso(rec(13, true, [1, ...int(500), ...int(500)]));
  const oldDBT = dso(rec(18, true, [...int(70), 0, 1, 0]));
  const oldDBTlight = dso(rec(18, true, [...int(70), 1, 0, 1]));
  for (const allowTest of [true, false]) {
    const tag = allowTest ? 'dev' : 'prod';
    let r = decode(oldHH, allowTest);
    check(N(r.settings).doubleHeadhunter.enabled && N(r.settings).doubleHeadhunter.params.copyHpPercent === 70 && r.warnings.length === 0, `${tag}: old Headhunter 70 % link keeps 70, no warning`);
    r = decode(oldDB, allowTest);
    check(N(r.settings).doubleBalore.enabled && N(r.settings).doubleBalore.params.hpPercent === 50 && r.warnings.length === 0, `${tag}: old second-round 50 % link keeps 50`);
    r = decode(oldJT, allowTest);
    const j = N(r.settings).juliusTwin;
    check(j.enabled && j.params.mode === 'twin' && j.params.twinHp === 500 && j.params.twinHpPercent === 100 && r.warnings.length === 0, `${tag}: old Julius link (3 params) -> mode twin, fixed 500, no warning (${JSON.stringify(j.params)} ${JSON.stringify(r.warnings)})`);
    r = decode(oldJTrefill, allowTest);
    check(N(r.settings).juliusTwin.params.mode === 'refill', `${tag}: old Julius refill link -> refill`);
    r = decode(oldDBT, allowTest);
    const t = N(r.settings).doubleBaloreTogether;
    if (allowTest) check(t.enabled && t.params.copyHpPercent === 70 && t.params.throttle === 'normal' && r.warnings.length === 0, `dev: old both-at-once link keeps 70 % and throttle normal (${JSON.stringify(t.params)} ${JSON.stringify(r.warnings)})`);
    else check(t.enabled && t.params.copyHpPercent === 70 && t.params.throttle === 'off' && r.warnings.some((w) => /test variants/.test(w)), `prod: old both-at-once link -> 70 %, throttle off, test-variant warning (${JSON.stringify(t.params)} ${JSON.stringify(r.warnings)})`);
    r = decode(oldDBTlight, allowTest);
    const t2 = N(r.settings).doubleBaloreTogether;
    check(t2.params.placement === 'offset' && t2.params.mirror === false && t2.params.throttle === (allowTest ? 'light' : 'off'), `${tag}: old both-at-once offset/nomirror/light link (${JSON.stringify(t2.params)})`);
    // both on in one hand-made link: the second round alone, a warning naming both
    r = decode(dso(rec(17, true, [...int(50)]), rec(18, true, [...int(70), 0, 1, 0])), allowTest);
    const nb = N(r.settings);
    check(nb.doubleBalore.enabled && !nb.doubleBaloreTogether.enabled && r.warnings.some((w) => /Double Balore \(second round\)/.test(w) && /both at once/.test(w)), `${tag}: link with both -> second round only + warning (${JSON.stringify(r.warnings)})`);
  }

  // ------------------------------------------------------------------ new round trips
  const all: DiamondSettings = { enabled: true, mods: { doubleHeadhunter: { enabled: true }, doubleBalore: { enabled: false }, doubleBaloreTogether: { enabled: true }, juliusTwin: { enabled: true } } as Any };
  for (const [label, s] of [
    ['defaults', all],
    ['values', core.setDiamondParam(core.setDiamondParam(core.setDiamondParam(all, 'juliusTwin', 'twinHpPercent', 35), 'juliusTwin', 'mode', 'twin'), 'doubleBaloreTogether', 'copyHpPercent', 45)],
  ] as [string, DiamondSettings][]) {
    for (const allowTest of [true, false]) {
      const enc = core.encodeDiamondLink(s);
      const r = core.decodeDiamondLink({ ds: '1', dso: enc.dso, dsdbg: enc.dsdbg }, { allowTest });
      check(core.diamondSettingsEqual(r.settings, s) && r.warnings.length === 0, `round trip ${label} (${allowTest ? 'dev' : 'prod'})`);
    }
  }
  // the dso of the all-defaults settings carries every parameter of an enabled mod (a later default change keeps it)
  const enc = core.diamondLinkBytes(all).dso!;
  check(enc.length > 2, `dso bytes of default mods present (${enc.length} B)`);
  // full share URL round trip
  const comb: CombinedSettings = { ...core.defaultCombinedSettings(), diamond: all };
  const url = core.encodeShareUrl(comb, 'https://aos.invalid/');
  const back = core.parseShareUrl(url, { allowDiamondTest: false });
  check(core.diamondSettingsEqual(back.settings.diamond, all) && !back.warnings.some((w) => /DiamondSoul|test/.test(w)), `share URL round trip (prod) ${JSON.stringify(back.warnings)}`);

  // ------------------------------------------------------------------ exclusion in every settings path
  const both: DiamondSettings = { enabled: true, mods: { doubleBalore: { enabled: true }, doubleBaloreTogether: { enabled: true } } as Any };
  check(JSON.stringify(core.activeDiamondMods(both)) === '["doubleBalore"]', 'activeDiamondMods(both) = second round');
  check(JSON.stringify(core.activeDiamondMods(both, { allowTest: false, implementedOnly: true })) === '["doubleBalore"]', 'prod activeDiamondMods(both) = second round');
  check(!core.normalizeDiamondSettings(both).mods.doubleBaloreTogether.enabled, 'normalize(both): both-at-once off');
  check(core.diamondModExcluder(both, 'doubleBaloreTogether')?.by === 'doubleBalore', 'excluder named');
  check(!/both at once/.test(core.diamondSummary(both)), `summary(both) = ${core.diamondSummary(both)}`);
  let u = core.setDiamondModEnabled({ enabled: true }, 'doubleBaloreTogether', true);
  u = core.setDiamondModEnabled(u, 'doubleBalore', true);
  check(JSON.stringify(core.activeDiamondMods(u)) === '["doubleBalore"]', 'updater path: second round wins');
  // presets
  for (const p of core.DIAMOND_PRESETS) {
    const s = p.settings();
    const n = core.normalizeDiamondSettings(s);
    const raw = (s.mods ?? {}) as Any;
    check(!(raw.doubleBalore?.enabled && raw.doubleBaloreTogether?.enabled), `preset ${p.id}: never both Double Balore switches`);
    check(core.matchDiamondPreset(core.applyDiamondPreset(p.id))?.id === p.id, `preset ${p.id}: matches itself after apply`);
    const on = core.activeDiamondMods(s);
    info.push(`preset ${p.id}: ${on.join(',') || '-'}`);
    if (on.includes('juliusTwin')) check(n.mods.juliusTwin.params.mode === 'twinShare' && n.mods.juliusTwin.params.twinHpPercent === 100, `preset ${p.id}: Julius twin at 100 % share`);
    if (on.includes('doubleHeadhunter')) check(n.mods.doubleHeadhunter.params.copyHpPercent === 100, `preset ${p.id}: Headhunter copy 100`);
    if (on.includes('doubleBalore')) check(n.mods.doubleBalore.params.hpPercent === 100, `preset ${p.id}: second round 100`);
    if (on.includes('doubleBaloreTogether')) {
      const q = n.mods.doubleBaloreTogether.params;
      check(q.copyHpPercent === 100 && q.throttle === 'off' && q.placement === 'mirrored' && q.mirror === true, `preset ${p.id}: both-at-once 100 %, throttle off, mirrored`);
    }
  }
  const tdb = core.normalizeDiamondSettings(core.diamondPreset('test-double-balore')!.settings());
  check(!tdb.mods.balore.enabled && tdb.mods.doubleBalore.enabled && !tdb.mods.doubleBaloreTogether.enabled, 'Test: Double Balore = second round only, challenge off');
  const tdbt = core.normalizeDiamondSettings(core.diamondPreset('test-double-balore-together')!.settings());
  check(!tdbt.mods.balore.enabled && !tdbt.mods.doubleBalore.enabled && tdbt.mods.doubleBaloreTogether.enabled && tdbt.mods.gym.enabled, 'Test: Double Balore (both at once) = both-at-once only + gym');
  // an old "DiamondSoul (test)" link: Julius mode twin (the old default) -> no longer matches the test preset
  const oldTest = core.normalizeDiamondSettings(core.diamondPreset('test')!.settings());
  oldTest.mods.juliusTwin.params.mode = 'twin';
  const m = core.matchDiamondPreset(core.compactDiamondSettings(oldTest));
  info.push(`old DiamondSoul (test) link (Julius mode twin) matches preset: ${m ? m.id : 'none (shown as custom)'}`);

  // ------------------------------------------------------------------ summary lines (spoiler header)
  const old = decode(dso(rec(8, true, [...int(70), 0, 1]), rec(13, true, [0, ...int(500), ...int(500)]), rec(18, true, [...int(70), 0, 1, 0])), true).settings;
  info.push(`summary(old link, dev): ${core.diamondSummary(old)}`);
  info.push(`summary(new defaults): ${core.diamondSummary(all)}`);

  for (const x of info) console.log('info: ' + x);
  console.log(`links-hp: ${ok.length} ok, ${fails.length} failed`);
  for (const f of fails) console.log('FAIL: ' + f);
  return fails.length ? 1 : 0;
}
