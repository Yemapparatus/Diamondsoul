// Fuse share links, byte-identical to the original builder and parser (docs/re/fuse-settings.md §5).

import type { FuseSettings } from '../../engines/types';
import { FUSE_OPTIONS, FUSE_VERSION, normalizeFuseOptions, parseFuseOptionValue } from './schema';

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

/**
 * Scala `StringOps.toIntOption` as Fuse uses it for `seed=`: optional sign, decimal digits, int32 range;
 * anything else (empty, "+", overflow, "%2B5", spaces) is None. Fuse's page never percent-decodes, and
 * the browser percent-encodes every non-ASCII character of a URL, so only ASCII digits can reach it.
 */
export function toIntOption(s: string): number | null {
  if (!/^[+-]?[0-9]+$/.test(s)) return null;
  const digits = s.replace(/^[+-]/, '').replace(/^0+(?=.)/, '');
  if (digits.length > 10) return null;
  const v = Number(s);
  return v >= INT_MIN && v <= INT_MAX ? v | 0 : null;
}

/** True for a signed 32-bit integer (the only seeds Fuse can hold). */
export function isFuseSeed(seed: unknown): seed is number {
  return typeof seed === 'number' && Number.isInteger(seed) && seed >= INT_MIN && seed <= INT_MAX;
}

/**
 * Fuse's share-link query without the leading "?": `seed=<int32>&v=20260913&` then every option in
 * option order, Basic and Advanced always, Obscure only when not at the default, values raw (no
 * percent-encoding; pretty/fuse.js 6369-6396). Values are first normalised the way Fuse would read them.
 */
export function encodeFuseQuery(fuse: FuseSettings): string {
  if (!isFuseSeed(fuse.seed)) throw new RangeError(`Fuse seed must be a signed 32-bit integer, got ${String(fuse.seed)}`);
  const values = normalizeFuseOptions(fuse.options);
  const parts = FUSE_OPTIONS.filter((o) => !(o.view === 'Obscure' && values[o.key] === o.default)).map((o) => `${o.key}=${values[o.key]}`);
  return `seed=${fuse.seed}&v=${FUSE_VERSION}&${parts.join('&')}`;
}

/** A link for the original Fuse page: `base` up to its first "?" (Fuse keeps the path, e.g. /beta/). */
export function encodeFuseShareUrl(base: string, fuse: FuseSettings): string {
  const q = base.indexOf('?');
  return `${q >= 0 ? base.slice(0, q) : base}?${encodeFuseQuery(fuse)}`;
}

export interface ParsedFuseQuery {
  seed: number;
  /** All 41 options as Fuse reads them. */
  options: Record<string, string>;
  /** Fuse locks its page (read-only controls) whenever the key "seed" is present, even when empty or invalid. */
  locked: boolean;
  /** The `v` value, or null when absent. Fuse warns on a locked page when it is missing or not FUSE_VERSION. */
  version: string | null;
  /** True when Fuse would show its "Share Link Version Mismatch" warning. */
  versionMismatch: boolean;
  /** True when at least one key Fuse reads (seed, v or an option key) is present. */
  hasFuseKeys: boolean;
}

/**
 * Splits a query like Fuse's page (pretty/fuse.js 5856-5893): pieces on "&" (trailing empties dropped by
 * Java's split), each split at its FIRST "=", pieces without "=" ignored, no URL-decoding, LAST duplicate wins.
 */
export function fuseQueryMap(search: string): Map<string, string> {
  const q = search.startsWith('?') ? search.slice(1) : search;
  const map = new Map<string, string>();
  if (q.length === 0) return map;
  for (const part of q.split('&')) {
    const i = part.indexOf('=');
    if (i !== -1) map.set(part.slice(0, i), part.slice(i + 1));
  }
  return map;
}

/**
 * Fuse's parser for `location.search` (with or without the leading "?"). Quirks kept: unknown values fall
 * back to the default, booleans accept only "true" in any letter case, `seed` uses toIntOption (invalid -> 0),
 * legacy keys such as `doublechaos` are ignored (§5.4).
 */
export function parseFuseQuery(search: string): ParsedFuseQuery {
  const map = fuseQueryMap(search);
  const options = Object.fromEntries(FUSE_OPTIONS.map((o) => [o.key, parseFuseOptionValue(o, map.get(o.key))]));
  const locked = map.has('seed');
  const seed = locked ? toIntOption(map.get('seed')!) ?? 0 : 0;
  const version = map.has('v') ? map.get('v')! : null;
  const hasFuseKeys = locked || version !== null || FUSE_OPTIONS.some((o) => map.has(o.key));
  return { seed, options, locked, version, versionMismatch: locked && version !== FUSE_VERSION, hasFuseKeys };
}
