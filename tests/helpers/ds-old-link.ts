// Hand-made DiamondSoul link records, for links made before a mod was retired: the current encoder no longer writes
// a retired mod (compactDiamondSettings drops it), so tests that decode such an old link build its record here, in
// the codec's format (src/core/diamond/codec.ts): [mod code][varint payload length][enabled][each parameter].

import type { DsBoss, DsModId, DsParamValue } from '../../src/engines/types';
import { dsMod, encodeQolBytes, paramDefault } from '../../src/core';

function varint(out: number[], v: number): void {
  let x = v >>> 0;
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
}

/** One record: the mod on or off, each parameter as given or its default. */
export function oldRecord(id: DsModId, enabled: boolean, params: Record<string, DsParamValue> = {}): number[] {
  const def = dsMod(id)!;
  const payload = [enabled ? 1 : 0];
  for (const p of def.params) {
    const v = params[p.id] ?? paramDefault(p);
    if (p.kind === 'bool') payload.push(v ? 1 : 0);
    else if (p.kind === 'int') varint(payload, (((v as number) << 1) ^ ((v as number) >> 31)) >>> 0);
    else if (p.kind === 'choice') payload.push(p.choices.findIndex((c) => c.value === v));
    else if (p.kind === 'multi') varint(payload, p.choices.reduce((m, c, i) => ((v as string[]).includes(c.value) ? m | (1 << i) : m), 0));
    else for (const b of p.bosses) payload.push(p.choices.findIndex((c) => c.value === ((v as Partial<Record<DsBoss, string>>)[b] ?? p.default[b])));
  }
  const out = [def.code];
  varint(out, payload.length);
  return [...out, ...payload];
}

/** A dso= value holding these records (format version 1, naming-screen markers recomputed). */
export function oldDso(...records: number[][]): string {
  return encodeQolBytes(Uint8Array.from([1, 0, ...records.flat()]));
}
