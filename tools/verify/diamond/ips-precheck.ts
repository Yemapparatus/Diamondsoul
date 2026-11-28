// Skeptic: DiamondSoul never silently overwrites a byte a user IPS patch ("Before" or "After" randomizing) wrote at a
// DiamondSoul site, trampoline, frame hook or in its block: generation must stop with DIAMOND_PRECHECK naming it; and
// when the IPS bytes do not meet a site the mod writes, the IPS bytes survive in the output untouched.
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs ips-precheck.ts

import type { CombinedSettings, DiamondSettings, DsModId } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { GBA, H, makeEnv, regionAt, type Any } from './common';

function ips(recs: [number, number[]][]): Uint8Array {
  const o: number[] = [...Buffer.from('PATCH')];
  for (const [off, data] of recs) o.push((off >> 16) & 255, (off >> 8) & 255, off & 255, (data.length >> 8) & 255, data.length & 255, ...data);
  o.push(...Buffer.from('EOF'));
  return Uint8Array.from(o);
}
const on = (...ids: DsModId[]): DiamondSettings => ids.reduce<DiamondSettings>((d, id) => core.setDiamondModEnabled(d, id, true), { enabled: true });

export async function main(): Promise<number> {
  const env = await makeEnv();
  const fails: string[] = [];
  const base = core.applyCombinedPreset('CopperSoul2026');
  base.fuse.seed = 2024;
  type Case = { what: string; when: 'before' | 'after'; recs: [number, number[]][]; d: DiamondSettings; test?: boolean; expect: 'refuse' | 'ok' };
  const cases: Case[] = [
    { what: 'Death normal-mask site', when: 'after', recs: [[0x0be92e, [0x1f]]], d: on('deathSickles'), expect: 'refuse' },
    { what: 'Death normal-mask site, mod off (other mod on)', when: 'after', recs: [[0x0be92e, [0x1f]]], d: on('chaosDvd'), expect: 'ok' },
    { what: 'Death hard-mask site, level hard (site not written)', when: 'after', recs: [[0x0be93c, [0x2f]]], d: on('deathSickles'), expect: 'ok' },
    { what: 'Death hard-mask site, level hardest', when: 'after', recs: [[0x0be93c, [0x2f]]], d: core.setDiamondParam(on('deathSickles'), 'deathSickles', 'level', 'hardest'), expect: 'refuse' },
    { what: 'byte in the DiamondSoul block (weapon slot)', when: 'after', recs: [[0x7b5000, [0x42]]], d: on('deathSickles'), expect: 'refuse' },
    { what: 'byte in the DiamondSoul reserve', when: 'after', recs: [[0x7cfff0, [0x42]]], d: on('juliusTwin'), expect: 'refuse' },
    { what: 'speed trampoline slot', when: 'after', recs: [[0x1075b8, [0x00, 0x01]]], d: on('enemySpeed'), expect: 'refuse' },
    { what: 'speed call site', when: 'before', recs: [[0x000b96, [0x00, 0xf0, 0x00, 0xf8]]], d: on('grahamSpeed'), expect: 'refuse' },
    { what: 'frame-hook literal (another per-frame hook)', when: 'after', recs: [[0x043104, [0x01, 0x00, 0xd0, 0x08]]], d: on('chaosDvd'), expect: 'refuse' },
    { what: 'input-stamp site', when: 'before', recs: [[0x0009a0, [0x00, 0xb5]]], d: on('juliusTwin'), expect: 'refuse' },
    { what: 'Create_BossOrb site', when: 'after', recs: [[0x0d6efa, [0x00, 0x00]]], d: on('doubleHeadhunter'), expect: 'refuse' },
    { what: 'snake heap call, v2 off (site not written)', when: 'after', recs: [[0x0a57f4, [0x00, 0x00, 0x00, 0x00]]], d: on('chaosDesperation'), expect: 'ok' },
    { what: 'snake heap call, v2 on', when: 'after', recs: [[0x0a57f4, [0x00, 0x00, 0x00, 0x00]]], d: core.setDiamondParam(on('chaosDesperation'), 'chaosDesperation', 'doubleChaos', 'staticBuffer'), test: true, expect: 'refuse' },
    { what: 'a byte next to the frame hook (not a site)', when: 'after', recs: [[0x043108, [0x11]]], d: on('chaosDvd', 'deathSickles'), expect: 'ok' },
  ];
  for (const c of cases) {
    const s: CombinedSettings = {
      ...base,
      patches: { mode: 'ips', before: c.when === 'before' ? [{ name: 'x.ips', bytes: ips(c.recs) }] : [], after: c.when === 'after' ? [{ name: 'x.ips', bytes: ips(c.recs) }] : [] } as Any,
      diamond: c.d,
    };
    let r: Any = null;
    let err: Any = null;
    try {
      r = await env.gen(s, c.test ?? false);
    } catch (e) {
      err = e;
    }
    if (c.expect === 'refuse') {
      if (!err) fails.push(`${c.what}: generated although an IPS patch changed a DiamondSoul byte`);
      else if (err.code !== 'DIAMOND_PRECHECK') fails.push(`${c.what}: failed with ${err.code ?? err.name}: ${String(err.message).slice(0, 160)}`);
      else console.log(`refused as expected: ${c.what}: ${String(err.message).slice(0, 170)}`);
    } else {
      if (err) {
        fails.push(`${c.what}: refused although no written site is touched: ${String(err.message).slice(0, 200)}`);
        continue;
      }
      // the IPS bytes survive
      for (const [off, data] of c.recs) {
        for (let k = 0; k < data.length; k++) {
          const o = off + k;
          if (r.rom[o] !== data[k] && c.when === 'after') fails.push(`${c.what}: IPS byte at ${H(o + GBA)} (${regionAt(o)?.name ?? '-'}) was overwritten`);
        }
      }
      console.log(`generated as expected: ${c.what}`);
    }
  }
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
