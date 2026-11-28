// The ORIGINAL QoL page driven through its real UI (jsdom), loaded with OUR share query (src/core encodeQolQuery),
// vs our engine on the same settings. Covers raw u16 stats via `st`, Shanoa via `ch=1`, every ban list.
import fs from 'node:fs';
import { encodeQolQuery } from '../../../src/core';
import { engine, oracle, diffSummary, S, all, sfc32, randomSettings, FLAG_KEYS, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS } from './common';

async function main() {
  const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
  const r = sfc32(0x0451);
  const ev = S({ muteBGM: true, character: 'shanoa', startingStats: { hp: 0, mp: 65535, str: 40000, con: 1, int: 10000, lck: 30001 }, minaHeal: 2, hammerShop: 1 });
  for (const k of FLAG_KEYS) (ev as any)[k] = true;
  ev.equipmentBans = { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) };
  ev.soulBans = { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) };
  const cases = [ev, S({ character: 'shanoa' }), S({ startingStats: { hp: 0, mp: 0, str: 0, con: 0, int: 0, lck: 0 } })];
  for (let i = 0; i < 9; i++) cases.push(randomSettings(r));
  let fails = 0;
  for (const [i, s] of cases.entries()) {
    const q = encodeQolQuery(s);
    const res = await oracle.patchViaUI(rom, { query: q, muteBGM: s.muteBGM });
    const d = diffSummary(engine.patch(rom, s), res.bytes);
    if (d) fails++;
    console.log(`#${i} ${d ? 'FAIL ' + d : 'ok'} query=${q.slice(0, 80)} pageUrl=${String(res.url).slice(0, 60)}`);
  }
  console.log(`DONE uicheck n=${cases.length} fails=${fails}`);
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
