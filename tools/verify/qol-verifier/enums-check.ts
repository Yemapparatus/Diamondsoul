// enums.ts vs the live original bundle enums (order, ids, counts) + bitfield layouts vs the original classes.
import { oracle, S, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS } from './common';
import { equipmentBanBits, soulBanBits } from '../../../src/engines/qol';

const Q = oracle.getInternals();
const cmp = (name: string, ours: readonly { id: number; name: string }[], orig: Record<string, number>) => {
  const o = Object.entries(orig).map(([n, id]) => `${n}=${id}`).join('|');
  const u = ours.map((e) => `${e.name}=${e.id}`).join('|');
  console.log(`${name}: ${o === u ? 'OK' : 'MISMATCH'} (${ours.length} vs ${Object.keys(orig).length})`);
  if (o !== u) console.log('  orig ' + o + '\n  ours ' + u);
};
cmp('weapons', QOL_WEAPONS, Q.b.WEAPONS);
cmp('armor', QOL_ARMOR, Q.b.ARMOR_ACCESSORIES);
cmp('red', QOL_RED_SOULS, Q.R.RED);
cmp('blue', QOL_BLUE_SOULS, Q.R.BLUE);
cmp('yellow', QOL_YELLOW_SOULS, Q.R.YELLOW);

// bitfields: every single id vs the original AA / x1 flipBitOn
let bad = 0;
for (const e of QOL_WEAPONS) { const a = new Q.AA(); a.flipBitOn(Q.AA.TYPE_WEAPON, e.id); const b = equipmentBanBits(S({ equipmentBans: { weapons: [e.id], armor: [] } })); if (Buffer.compare(Buffer.from(a.bytes), Buffer.from(b))) bad++; }
for (const e of QOL_ARMOR) { const a = new Q.AA(); a.flipBitOn(Q.AA.TYPE_ARMACC, e.id); const b = equipmentBanBits(S({ equipmentBans: { weapons: [], armor: [e.id] } })); if (Buffer.compare(Buffer.from(a.bytes), Buffer.from(b))) bad++; }
for (const [t, tab, key] of [[Q.x1.TYPE_RED, QOL_RED_SOULS, 'red'], [Q.x1.TYPE_BLUE, QOL_BLUE_SOULS, 'blue'], [Q.x1.TYPE_YELLOW, QOL_YELLOW_SOULS, 'yellow']] as const) {
  for (const e of tab) { const a = new Q.x1(); a.flipBitOn(t, e.id); const sb: any = { red: [], blue: [], yellow: [] }; sb[key] = [e.id]; const b = soulBanBits(S({ soulBans: sb })); if (Buffer.compare(Buffer.from(a.bytes), Buffer.from(b))) bad++; }
}
console.log(`bitfield single-id mismatches: ${bad}`);
oracle.closeEnv();
