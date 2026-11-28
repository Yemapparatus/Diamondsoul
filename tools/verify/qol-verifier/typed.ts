// Typed stat strings: original reducer (updateStat) vs core clampQolStat + our engine.
import fs from 'node:fs';
import { clampQolStat } from '../../../src/core';
import { engine, oracle, diffSummary, S, SOMA_STATS } from './common';
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const map: any = { hp: 'hp', mp: 'mp', str: 'strength', con: 'constitution', int: 'intelligence', lck: 'luck' };
let fails = 0, n = 0;
for (const k of ['hp', 'mp', 'str', 'con', 'int', 'lck'] as const) for (const t of ['abc', '', '1e5', '-0', ' 42 ', '0x10', 'Infinity', '-Infinity', '9999.9', '30000.5', '65536', '1e-7', '0b11']) {
  const s = S({ startingStats: { ...SOMA_STATS, [k]: clampQolStat(k, t) } });
  const env = oracle.getEnv();
  const o = oracle.patch(rom, { startingStats: { [map[k]]: t } });
  env.captured.length = 0;
  const d = diffSummary(engine.patch(rom, s), o); n++;
  if (d) { fails++; console.log(`FAIL ${k}='${t}' core=${clampQolStat(k, t)}: ${d}`); }
}
console.log(`DONE typed n=${n} fails=${fails}`);
