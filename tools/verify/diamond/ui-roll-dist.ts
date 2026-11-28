// UI/spoiler skeptic: distribution of the per-seed rolls the spoiler prints (swarm kind, windy-or-bouncy, DVD start)
// over many seeds, and how often all three challenge swarms (Great Armor, Big Golem, Legion) get the same kind
// (expected 1/16 for independent uniform rolls). Pure: uses only the engine's RNG and the stream names.
// Usage: node tools/verify/diamond/run.mjs ui-roll-dist.ts [n=4000]
import { dsRng } from '../../../src/engines/diamond/rng';

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 4000);
  const kinds = ['ghost', 'wingedSkeleton', 'medusaBlue', 'medusaYellow'];
  const bosses = ['greatArmor', 'bigGolem', 'legion'];
  const hist: Record<string, number[]> = {};
  let allSame = 0;
  const effHist: Record<string, number[]> = {};
  for (let i = 0; i < n; i++) {
    const seed = (i * 2654435761) | 0;
    const picks = bosses.map((b) => {
      const k = dsRng(`swarms/boss/${b}`, seed).int(4);
      (hist[b] ??= [0, 0, 0, 0])[k]!++;
      return k;
    });
    if (picks.every((p) => p === picks[0])) allSame++;
    for (const b of ['greatArmor', 'bigGolem', 'balore']) {
      const e = dsRng(`roomEffects/boss/${b}`, seed).int(2);
      (effHist[b] ??= [0, 0])[e]!++;
    }
  }
  console.log('swarm kind histogram', Object.fromEntries(Object.entries(hist).map(([b, h]) => [b, Object.fromEntries(h.map((c, i) => [kinds[i], c]))])));
  console.log(`all three the same kind: ${allSame} of ${n} (${((allSame / n) * 100).toFixed(2)} %, expected 6.25 %)`);
  console.log('effect histogram (index 0/1)', effHist);
  return 0;
}
