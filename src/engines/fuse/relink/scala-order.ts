// Iteration orders of the Scala 2.13 collections the original relinker iterates (Fuse is Scala.js). Only two of
// its outputs depend on them: the order of the "%s - %08X" log lines (an immutable Map built from a mutable
// HashMap) and, for duplicate keys, which hook wins in a Map[String, Int]. See docs/RELINK.md "Scala orders".

/** java.lang.String.hashCode (UTF-16 code units, int32). */
export function javaStringHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

/** scala.collection.mutable.HashMap.improveHash. */
function mutableImprove(h: number): number {
  return h ^ (h >>> 16);
}

/** scala.collection.Hashing.improve (immutable CHAMP HashMap). */
function champImprove(hcode: number): number {
  let h = (hcode + ~(hcode << 9)) | 0;
  h ^= h >>> 14;
  h = (h + (h << 4)) | 0;
  return h ^ (h >>> 10);
}

/** HashMap.tableSizeFor. */
function tableSizeFor(capacity: number): number {
  const c = Math.max(capacity - 1, 4);
  return Math.min(2 ** (31 - Math.clz32(c)) * 2, 1 << 30);
}

interface MutableEntry<K, V> {
  key: K;
  value: V;
  hash: number;
  seq: number;
}

/**
 * Model of scala.collection.mutable.HashMap (load factor 0.75): keeps the table length exactly like put0 /
 * growTable / sizeHint, so that iteration order (bucket = hash & (len-1), then hash ascending, then insertion)
 * matches the original.
 */
export class ScalaMutableHashMap<K, V> {
  private len: number;
  private threshold: number;
  private seq = 0;
  private readonly entries = new Map<K, MutableEntry<K, V>>();

  constructor(
    private readonly hashOf: (k: K) => number,
    initialCapacity = 16,
  ) {
    this.len = tableSizeFor(initialCapacity);
    this.threshold = Math.trunc(this.len * 0.75);
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: K): V | undefined {
    return this.entries.get(key)?.value;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  /** HashMap.sizeHint (called by addAll with the added collection's size, not the cumulative one). */
  sizeHint(n: number): void {
    const target = tableSizeFor(Math.trunc((n + 1) / 0.75));
    if (target > this.len) this.grow(target);
  }

  /** put0: the growth check runs before the key lookup, so even an update can grow the table. */
  put(key: K, value: V): void {
    if (this.entries.size + 1 >= this.threshold) this.grow(this.len * 2);
    const e = this.entries.get(key);
    if (e) e.value = value;
    else this.entries.set(key, { key, value, hash: mutableImprove(this.hashOf(key)), seq: this.seq++ });
  }

  private grow(len: number): void {
    this.len = len;
    this.threshold = Math.trunc(len * 0.75);
  }

  /** Entries in iteration order. */
  ordered(): Array<[K, V]> {
    const mask = this.len - 1;
    return [...this.entries.values()]
      .sort((a, b) => (a.hash & mask) - (b.hash & mask) || a.hash - b.hash || a.seq - b.seq)
      .map((e) => [e.key, e.value]);
  }
}

/**
 * Key order of a scala.collection.immutable.Map holding `keys` (distinct, in insertion order): Map1..Map4 keep
 * insertion order, larger maps are CHAMP tries iterated pre-order (node payloads by 5-bit fragment, then
 * sub-nodes by fragment; full-hash collisions keep insertion order).
 */
export function immutableMapOrder<K>(keys: readonly K[], hashOf: (k: K) => number): K[] {
  if (keys.length <= 4) return [...keys];
  const items = keys.map((key) => ({ key, hash: champImprove(hashOf(key)) }));
  const out: K[] = [];
  const walk = (group: typeof items, shift: number): void => {
    if (shift >= 32) {
      for (const it of group) out.push(it.key);
      return;
    }
    const byFrag = new Map<number, typeof items>();
    for (const it of group) {
      const f = (it.hash >>> shift) & 31;
      const g = byFrag.get(f);
      if (g) g.push(it);
      else byFrag.set(f, [it]);
    }
    const frags = [...byFrag.keys()].sort((a, b) => a - b);
    for (const f of frags) {
      const g = byFrag.get(f)!;
      if (g.length === 1) out.push(g[0].key);
    }
    for (const f of frags) {
      const g = byFrag.get(f)!;
      if (g.length > 1) walk(g, shift + 5);
    }
  };
  walk(items, 0);
  return out;
}

/** Int.## is the value itself. */
export const intHash = (n: number): number => n | 0;

/**
 * Key order of the relinker's symbol map (pretty/fuse.js 6823-6847):
 *   (D.map(f) ++ lists.map(g)).toMap
 * where D is the mutable HashMap of global definitions (`dOrder` = its iteration order) and `lists` the
 * immutable Map of symbol-list names (`listNames` in chunk order). map() rebuilds D into a default-sized
 * mutable HashMap, ++ copies both into a fresh one (sizeHint per part), toMap keeps that order up to 4 keys
 * and becomes a CHAMP trie beyond.
 */
export function relinkSymbolOrder(dOrder: readonly string[], listNames: readonly string[]): string[] {
  const mapped = new ScalaMutableHashMap<string, true>(javaStringHash);
  for (const k of dOrder) mapped.put(k, true);
  const lists = immutableMapOrder(listNames, javaStringHash);
  const merged = new ScalaMutableHashMap<string, true>(javaStringHash);
  merged.sizeHint(mapped.size);
  for (const [k] of mapped.ordered()) merged.put(k, true);
  merged.sizeHint(lists.length);
  for (const k of lists) merged.put(k, true);
  const order = merged.ordered().map(([k]) => k);
  return order.length <= 4 ? order : immutableMapOrder(order, javaStringHash);
}
