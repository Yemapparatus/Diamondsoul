// DiamondSoul's seeded random streams, independent of Fuse (docs/DIAMONDSOUL-DESIGN.md 2.6): state = FNV-1a 32 of
// the UTF-8 string "DiamondSoul/<tag>/<Fuse seed>", then mulberry32; int(n) = floor(u32 * n / 2^32). One stream per
// mod (tag = the mod id, or "<mod id>/<sub>"), so switching one mod never changes another mod's rolls, and Fuse's
// java.util.Random is never touched. Same algorithm as tools/re/diamond/proto/sw-roll.mjs.

export interface DsRng {
  /** Next u32. */
  next(): number;
  /** Integer in [0, n). */
  int(n: number): number;
  /** One element. */
  pick<T>(items: readonly T[]): T;
  /** A shuffled copy (Fisher-Yates from the end). */
  shuffle<T>(items: readonly T[]): T[];
  /** True with probability num/den. */
  chance(num: number, den: number): boolean;
}

export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(text)) {
    h ^= c;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function dsRng(tag: string, seed: number): DsRng {
  let s = fnv1a32(`DiamondSoul/${tag}/${seed}`);
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  // floor(u32 * n / 2^32) without BigInt: split u32 into 16-bit halves
  const int = (n: number): number => {
    if (!Number.isInteger(n) || n <= 0) throw new Error(`dsRng.int(${n})`);
    const u = next();
    return Math.floor(((u >>> 16) * n + (((u & 0xffff) * n) / 65536)) / 65536);
  };
  return {
    next,
    int,
    pick: (items) => {
      if (!items.length) throw new Error('dsRng.pick on an empty list');
      return items[int(items.length)]!;
    },
    shuffle: (items) => {
      const a = [...items];
      for (let i = a.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [a[i], a[j]] = [a[j]!, a[i]!];
      }
      return a;
    },
    chance: (num, den) => int(den) < num,
  };
}
