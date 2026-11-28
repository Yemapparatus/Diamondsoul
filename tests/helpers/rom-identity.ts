// Test helper: identifyRom() memoized by content inside one test file (docs/speedup/PLAN.md rank 9), for the
// `identity` option of generateCombined(). generateCombined documents that option as "identifyRom(rom) when the
// caller already has it"; output bytes do not depend on it, and a correct identity gives the same spoiler and
// warnings. identifyRom costs ~80 ms (CRC32 + Fuse checksum over 8 MiB); the key, length + sha1, ~15 ms.
//
// Keyed by content, never by object identity (tests mutate copies). Every call returns a deep copy.
// Modes: AOS_IDENTITY_MEMO=use (default) | verify (each hit is also computed live and must be equal) | off (computed
// live every time). AOS_CACHE=off and AOS_REFERENCE=1 also turn it off.

import crypto from 'node:crypto';
import { identifyRom, type RomIdentity } from '../../src/core/rom';
import { deepCopy, firstDifference, memoMode, reportMemoStats } from './memo-fuse';

const memo = new Map<string, RomIdentity>();
const MAX = 8;
const stats = { hits: 0, misses: 0, verified: 0 };
reportMemoStats('identity', () => ({ ...stats }));

export function romIdentityStats(): { hits: number; misses: number; verified: number } {
  return { ...stats };
}

export function memoIdentity(rom: Uint8Array): RomIdentity {
  const mode = memoMode('AOS_IDENTITY_MEMO');
  if (mode === 'off') return identifyRom(rom);
  const key = `${rom.length}:${crypto.createHash('sha1').update(rom).digest('hex')}`;
  const hit = memo.get(key);
  if (hit) {
    stats.hits++;
    if (mode === 'verify') {
      const d = firstDifference(hit, identifyRom(rom), 'identity');
      if (d) throw new Error(`memoIdentity verify: memoized identity differs from identifyRom() at ${d}`);
      stats.verified++;
    }
    return deepCopy(hit);
  }
  stats.misses++;
  const id = identifyRom(rom);
  memo.set(key, deepCopy(id));
  if (memo.size > MAX) memo.delete(memo.keys().next().value!);
  return id;
}
