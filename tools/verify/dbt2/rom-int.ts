// Verifier (integration skeptic, 2026-10-19): what the engine writes for the four copy mods with the new defaults,
// production vs dev reading of the test throttle, the Double Balore exclusion in the engine, "mod off writes nothing"
// for Double Balore (both at once), and the spoiler lines on the vanilla map and on Fuse presets (HP after Fuse).
// Nothing is written to disk. Usage: AOS_ROM=... node tools/verify/dbt2/run.mjs rom-int.ts [--no-fuse]

import fs from 'node:fs';
import crypto from 'node:crypto';
import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { applyDiamond } from '../../../src/engines/diamond/index';
import { makeEnv } from '../diamond/common';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const GBA = 0x08000000;
const DS = 0x087b0000;
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const sym = (mod: string, name: string) => DS + parseInt(JSON.parse(fs.readFileSync(`src/engines/diamond/templates/${mod}.json`, 'utf8')).symbols[name], 16) - GBA;
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);

/** Every byte range Double Balore (both at once) may write (layout.json module: slot, sixteen BL sites, five trampolines). */
function dbtRanges(): [number, number][] {
  const L = JSON.parse(fs.readFileSync('src/engines/diamond/layout.json', 'utf8')) as Any;
  const m = L.modules.doubleBaloreTogether;
  const out: [number, number][] = [];
  const num = (x: Any) => (typeof x === 'string' ? parseInt(x, 16) : x);
  for (const r of m.rom ?? []) out.push([num(r[0]) - GBA, num(r[0]) + num(r[1]) - GBA]);
  for (const s of m.sites ?? []) {
    const site = L.sites[s];
    out.push([num(site.start) - GBA, num(site.start) + num(site.len) - GBA]);
  }
  for (const t of m.trampolines ?? []) {
    const tr = L.trampolines[t];
    out.push([num(tr.start) - GBA, num(tr.start) + num(tr.len) - GBA]);
  }
  if (out.length !== 22) throw new Error(`expected 22 ranges (slot, 16 sites, 5 trampolines), got ${out.length}`);
  return out;
}

export async function main(args: string[]): Promise<number> {
  const fails: string[] = [];
  const ok: string[] = [];
  const info: string[] = [];
  const check = (cond: boolean, what: string) => (cond ? ok.push(what) : fails.push(what));
  const env = await makeEnv();
  const clean = env.clean;
  const ctx = (test: boolean) => ({ seed: 0, qol: null, order: 'fuse-then-qol' as const, cleanRom: clean, test });
  const ds = (mods: Record<string, Any>): DiamondSettings => ({ enabled: true, mods: mods as Any });
  const lineOf = (r: Any, re: RegExp) => (r.spoiler as string[]).find((l) => re.test(l)) ?? '';

  let ranges: [number, number][] = [];
  try {
    ranges = dbtRanges();
  } catch (e) {
    fails.push(`layout read: ${(e as Error).message}`);
  }
  info.push(`dbt ranges: ${ranges.map(([a, b]) => `${(a + GBA).toString(16)}-${(b + GBA).toString(16)}`).join(' ')}`);
  const dbtClean = (rom: Uint8Array) => ranges.every(([a, b]) => rom.subarray(a, b).every((x, i) => x === clean[a + i]));

  // ------------------------------------------------------------------ vanilla map: Double Balore (both at once)
  const dbtDef = applyDiamond(clean, ds({ doubleBaloreTogether: { enabled: true } }), ctx(false));
  const o = sym('doubleBaloreTogether', 'dbt_opts');
  const ob = dbtDef.rom.subarray(o, o + 0x30);
  info.push(`dbt_opts (prod, defaults): ${Buffer.from(ob).toString('hex')}`);
  check(ob[0x01] === 100 && u16(ob, 0x08) === 4000 && u16(ob, 0x0a) === 4000, `dbt option block: pct 100, copy 4000 of 4000 (${ob[1]}, ${u16(ob, 8)}, ${u16(ob, 10)})`);
  check((ob[0] & 0x20) === 0 && (ob[0] & 0x40) === 0 && (ob[0] & 0x80) === 0x80 && ob[0x14] === 0, `dbt flags: no alternate / altFlames, capacity on, reserve 0 (flags ${ob[0]!.toString(16)})`);
  check(ob[0x28] === 16 && ob[0x29] === 24 && ob[0x2a] === 24 && ob[0x2b] === 64 && ob[0x2c] === 40, 'dbt capacity tuning 16/24/24/64/40');
  const sp = lineOf(dbtDef, /Double Balore \(both at once/);
  info.push(`spoiler: ${sp}`);
  check(/100% of his HP \(4000 of 4000\)/.test(sp) && /each fires his eye beams at his own rate, as in the game/.test(sp) && !/take turns/.test(sp), 'dbt spoiler: 100 % (4000 of 4000), own rate');
  check(!dbtClean(dbtDef.rom), 'dbt on writes its ranges');
  // production run with the test throttle in the settings: same ROM as off, with a warning
  const dbtNormalProd = applyDiamond(clean, ds({ doubleBaloreTogether: { enabled: true, params: { throttle: 'normal' } } }), ctx(false));
  check(sha1(dbtNormalProd.rom) === sha1(dbtDef.rom), 'prod: throttle normal in the settings -> same ROM as the default');
  check(dbtNormalProd.warnings.some((w: string) => /test variants/.test(w)), `prod: test-variant warning (${JSON.stringify(dbtNormalProd.warnings)})`);
  // dev: the throttle is written
  const dbtNormalDev = applyDiamond(clean, ds({ doubleBaloreTogether: { enabled: true, params: { throttle: 'normal' } }, gym: { enabled: true } }), ctx(true));
  const obN = dbtNormalDev.rom.subarray(o, o + 0x30);
  check((obN[0] & 0x20) === 0x20 && obN[0x14] === 18 && (obN[0] & 0x80) === 0x80, 'dev: throttle normal -> alternate, reserve 18, capacity still on');
  check(/take turns/.test(lineOf(dbtNormalDev, /Double Balore \(both at once/)), 'dev: throttle spoiler says they take turns');
  // old 70 %: copy 2800
  const dbt70 = applyDiamond(clean, ds({ doubleBaloreTogether: { enabled: true, params: { copyHpPercent: 70 } } }), ctx(false));
  check(u16(dbt70.rom, o + 8) === 2800 && /70% of his HP \(2800 of 4000\)/.test(lineOf(dbt70, /both at once/)), 'dbt 70 %: 2800 of 4000');

  // ------------------------------------------------------------------ exclusion in the engine; mod off writes nothing
  const dbOnly = applyDiamond(clean, ds({ doubleBalore: { enabled: true } }), ctx(false));
  const bothOn = applyDiamond(clean, ds({ doubleBalore: { enabled: true }, doubleBaloreTogether: { enabled: true, params: { copyHpPercent: 30, placement: 'offset', mirror: false } } }), ctx(false));
  check(sha1(bothOn.rom) === sha1(dbOnly.rom), 'engine: both switches on = the second round alone (byte-identical)');
  check(dbtClean(bothOn.rom), 'engine: both on -> no byte of the both-at-once module or sites written');
  check(!(bothOn.spoiler as string[]).some((l) => /both at once/.test(l)) || (bothOn.spoiler as string[]).every((l) => !/a second Balore with .* fights next to the first/.test(l)), 'engine: no both-at-once spoiler line when excluded');
  info.push(`bothOn spoiler: ${(bothOn.spoiler as string[]).filter((l) => /Balore|Not in effect/.test(l)).join(' | ')}`);
  info.push(`bothOn warnings: ${JSON.stringify(bothOn.warnings)}`);
  const sp2 = lineOf(dbOnly, /Double Balore \(second round/);
  info.push(`spoiler: ${sp2}`);
  check(/100% of his HP \(4000 of 4000\)/.test(sp2), 'second round spoiler: 100 % (4000 of 4000)');
  // every other copy mod + the test-preset mods, both-at-once off with odd parameters vs default parameters
  const others = { doubleHeadhunter: { enabled: true }, juliusTwin: { enabled: true }, doubleBalore: { enabled: false }, deathSickles: { enabled: true }, chaosDvd: { enabled: true } };
  const offA = applyDiamond(clean, ds({ ...others, doubleBaloreTogether: { enabled: false } }), ctx(false));
  const offB = applyDiamond(clean, ds({ ...others, doubleBaloreTogether: { enabled: false, params: { copyHpPercent: 15, placement: 'offset', mirror: false, throttle: 'strict' } } }), ctx(true));
  check(sha1(offA.rom) === sha1(offB.rom), 'both-at-once off: its parameters change no byte (prod vs dev, odd params)');
  check(dbtClean(offA.rom), 'both-at-once off: none of its ranges written');
  const none = applyDiamond(clean, ds({ doubleBaloreTogether: { enabled: false, params: { copyHpPercent: 15 } }, doubleBalore: { enabled: false, params: { hpPercent: 10 } }, juliusTwin: { enabled: false, params: { mode: 'twin', twinHp: 3000 } }, doubleHeadhunter: { enabled: false, params: { copyHpPercent: 10 } } }), ctx(true));
  check(none.rom === clean || sha1(none.rom) === sha1(clean), 'master on, the four copy mods off with changed params: the clean ROM');
  check((none.writes ?? []).length === 0, 'and no writes');

  // ------------------------------------------------------------------ Headhunter, Julius on the vanilla map
  const hh = applyDiamond(clean, ds({ doubleHeadhunter: { enabled: true } }), ctx(false));
  const h = sym('doubleHeadhunter', 'dh_opts');
  info.push(`spoiler: ${lineOf(hh, /Double Headhunter/)}`);
  check(hh.rom[h + 1] === 100 && u16(hh.rom, h + 0x12) === u16(hh.rom, h + 0x10) && /100% of her HP \(700 of 700/.test(lineOf(hh, /Double Headhunter/)), 'Headhunter: 100 %, 700 of 700');
  const jt = applyDiamond(clean, ds({ juliusTwin: { enabled: true } }), ctx(false));
  const j = sym('juliusTwin', 'jt_opts');
  info.push(`spoiler: ${lineOf(jt, /Second Julius/)}`);
  check(u16(jt.rom, j + 4) === 6000 && /100% of Julius's HP \(6000 of 6000\)/.test(lineOf(jt, /Second Julius/)), `Julius default: twin 6000 (${u16(jt.rom, j + 4)})`);
  check((jt.rom[j]! & 0x02) === 0, 'Julius default: not the refill flag');
  const jtFixed = applyDiamond(clean, ds({ juliusTwin: { enabled: true, params: { mode: 'twin' } } }), ctx(false));
  check(u16(jtFixed.rom, j + 4) === 500 && /with 500 HP joins/.test(lineOf(jtFixed, /Second Julius/)), 'Julius mode twin: fixed 500 HP (old links)');
  const jtRefill = applyDiamond(clean, ds({ juliusTwin: { enabled: true, params: { mode: 'refill' } } }), ctx(false));
  check(u16(jtRefill.rom, j + 4) === 500 && (jtRefill.rom[j]! & 0x02) === 2, 'Julius refill: +500, refill flag');
  const jt35 = applyDiamond(clean, ds({ juliusTwin: { enabled: true, params: { twinHpPercent: 35 } } }), ctx(false));
  check(u16(jt35.rom, j + 4) === 2100, `Julius 35 %: 2100 (${u16(jt35.rom, j + 4)})`);
  // the old fixed-500 twin and today's module: only the option block's amount differs from the share run
  let diff = 0;
  for (let i = 0; i < clean.length; i++) if (jtFixed.rom[i] !== jt.rom[i]) diff++;
  info.push(`Julius share vs fixed 500: ${diff} bytes differ (option block amount, header hash, credit/markers)`);

  // ------------------------------------------------------------------ Fuse presets (HP after Fuse) through the pipeline
  if (!args.includes('--no-fuse')) {
    const runs: [string, number, string][] = [
      ['CopperSoul2026', 424242, 'fuse-then-qol'],
      ['fuse:AreaExpert', 4242, 'fuse-then-qol'],
    ];
    for (const [preset, seed, order] of runs) {
      const s: CombinedSettings = core.applyCombinedPreset(preset as Any);
      s.fuse.seed = seed;
      s.order = order as Any;
      s.diamond = ds({ doubleHeadhunter: { enabled: true }, doubleBaloreTogether: { enabled: true }, juliusTwin: { enabled: true } });
      const r = await env.gen(s, false);
      const lines = (r.spoiler as string).split('\n').filter((l) => /Double Headhunter|Double Balore|Second Julius|DiamondSoul settings/.test(l));
      for (const l of lines) info.push(`${preset} ${seed}: ${l.slice(0, 400)}`);
      const dbtL = lines.find((l) => /a second Balore with/.test(l)) ?? '';
      const m = /\((\d+) of (\d+)\)/.exec(dbtL);
      check(!!m && m[1] === m[2], `${preset} ${seed}: both-at-once copy = Balore's HP after Fuse (${m?.[0]})`);
      const jl = lines.find((l) => /a second Julius with/.test(l)) ?? '';
      const mj = /\((\d+) of (\d+)\)/.exec(jl);
      check(!!mj && mj[1] === mj[2], `${preset} ${seed}: Julius twin = Julius's HP after Fuse (${mj?.[0]})`);
      check(u16(r.rom, j + 4) === Number(mj?.[1]), `${preset} ${seed}: jt option amount = spoiler (${u16(r.rom, j + 4)})`);
      check(u16(r.rom, o + 8) === Number(m?.[1]) && r.rom[o + 1] === 100, `${preset} ${seed}: dbt option copy HP = spoiler`);
      // same with both Double Balore switches: the second round only
      const s2 = { ...s, diamond: ds({ doubleBalore: { enabled: true }, doubleBaloreTogether: { enabled: true } }) };
      const s3 = { ...s, diamond: ds({ doubleBalore: { enabled: true } }) };
      const r2 = await env.gen(s2, false);
      const r3 = await env.gen(s3, false);
      check(sha1(r2.rom) === sha1(r3.rom) && r2.filename === r3.filename, `${preset} ${seed}: both switches = second round alone (pipeline)`);
      const sl = (r2.spoiler as string).split('\n').find((l) => /DiamondSoul settings/.test(l)) ?? '';
      info.push(`${preset} ${seed} both switches settings line: ${sl}`);
      check(!/both at once/.test(sl), `${preset} ${seed}: settings line does not name both at once when excluded`);
      env.clearFuseCache();
    }
  }

  for (const x of info) console.log('info: ' + x);
  console.log(`rom-int: ${ok.length} ok, ${fails.length} failed`);
  for (const f of fails) console.log('FAIL: ' + f);
  return fails.length ? 1 : 0;
}
