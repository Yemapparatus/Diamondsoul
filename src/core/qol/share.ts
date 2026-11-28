// QoL share-link parameters, byte-identical to the original encoder/parser
// (component Gh, qol 13401-13468; docs/re/qol-engine.md §3.2, docs/re/qol-options.md §6).

import type { QolSettings } from '../../engines/types';
import { decodeQolBytes, encodeQolBytes } from './codec';
import {
  QOL_EQUIPMENT_BAN_BYTES,
  QOL_FLAG_ORDER,
  QOL_SOUL_BAN_BYTES,
  SOMA_STATS,
  defaultQolSettings,
  equipmentBanBytes,
  equipmentBansFromBytes,
  isSomaStats,
  qolFlagsWord,
  qolStatBytes,
  qolStatsFromBytes,
  soulBanBytes,
  soulBansFromBytes,
} from './settings';

/** The seven parameters the original reads, in the order its encoder writes them. */
export const QOL_QUERY_KEYS = ['flags', 'st', 'ebans', 'sbans', 'm', 'h', 'ch'] as const;

const nonZero = (b: Uint8Array) => b.some((x) => x !== 0);

/**
 * The original's share query (no leading "?"; "" for defaults): flags, st, ebans, sbans, m, h, ch, each only when
 * not at its default. Mute BGM is not part of it (the original keeps it in localStorage).
 */
export function encodeQolQuery(s: QolSettings): string {
  const parts: string[] = [];
  const w = qolFlagsWord(s);
  const flags = Uint8Array.of(w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255);
  if (nonZero(flags)) parts.push('flags=' + encodeQolBytes(flags));
  if (!isSomaStats(s.startingStats)) parts.push('st=' + encodeQolBytes(qolStatBytes(s.startingStats)));
  const e = equipmentBanBytes(s);
  if (nonZero(e)) parts.push('ebans=' + encodeQolBytes(e));
  const so = soulBanBytes(s);
  if (nonZero(so)) parts.push('sbans=' + encodeQolBytes(so));
  if (s.minaHeal === 1 || s.minaHeal === 2) parts.push('m=' + s.minaHeal);
  if (s.hammerShop === 1 || s.hammerShop === 2) parts.push('h=' + s.hammerShop);
  if (s.character === 'shanoa') parts.push('ch=1');
  return parts.join('&');
}

export interface ParsedQolQuery {
  /** Settings as the original page would load them (Mute BGM = false: it is not in the link). */
  settings: QolSettings;
  /** True when at least one of the seven QoL parameters is present. */
  hasQolKeys: boolean;
  /** The console errors the original would log ("Invalid ... query string"); the field keeps its default. */
  errors: string[];
}

/** Uint8Array element assignment of a character: ToNumber then ToUint8 (only "0".."9" give non-zero). */
const charByte = (c: string): number => (c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : 0);

/**
 * Parses `location.search` like the original's initial state: URLSearchParams (percent-decoding, "+" = space,
 * FIRST duplicate wins), empty values ignored. Quirks kept:
 * - `st` overlays the given bytes on Soma's stats (a short value changes only the leading stats) and is not clamped;
 * - `ch=1` sets the character WITHOUT changing the stats (Shanoa with Soma's stats), unlike choosing it in the UI;
 * - a codec prefix other than "0"/"1" yields raw characters: `st`/`flags` then read digits as byte values,
 *   `ebans`/`sbans` fail;
 * - `m`/`h`/`ch` use parseInt (so "2x" is 2 and "0x1" is 1) and ignore values outside their range.
 */
export function parseQolQuery(search: string): ParsedQolQuery {
  const F = new URLSearchParams(search);
  const s = defaultQolSettings();
  const errors: string[] = [];
  const st = F.get('st');
  const eb = F.get('ebans');
  const sb = F.get('sbans');
  const fl = F.get('flags');
  const m = F.get('m');
  const h = F.get('h');
  const ch = F.get('ch');
  if (st) {
    try {
      const d = decodeQolBytes(st);
      const data = qolStatBytes(SOMA_STATS); // `new wA` then data[x] = n[x] for every given byte (wA.fromBytes)
      for (let x = 0; x < d.length && x < data.length; x++) data[x] = typeof d === 'string' ? charByte(d[x]!) : d[x]!;
      s.startingStats = qolStatsFromBytes(data);
    } catch {
      errors.push('Invalid starting stats query string');
    }
  }
  if (eb) {
    try {
      const d = decodeQolBytes(eb);
      if (typeof d === 'string') throw new TypeError('n.subarray is not a function');
      s.equipmentBans = equipmentBansFromBytes(d.subarray(0, QOL_EQUIPMENT_BAN_BYTES));
    } catch {
      errors.push('Invalid ebans query string');
    }
  }
  if (sb) {
    try {
      const d = decodeQolBytes(sb);
      if (typeof d === 'string') throw new TypeError('n.subarray is not a function');
      s.soulBans = soulBansFromBytes(d.subarray(0, QOL_SOUL_BAN_BYTES));
    } catch {
      errors.push('Invalid sbans query string');
    }
  }
  if (fl) {
    try {
      const d = decodeQolBytes(fl);
      if (d.length > 4) throw new RangeError('offset is out of bounds'); // Uint8Array(4).set(...)
      const b = new Uint8Array(4);
      for (let i = 0; i < d.length; i++) b[i] = typeof d === 'string' ? charByte(d[i]!) : d[i]!;
      const w = (b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24)) >>> 0;
      QOL_FLAG_ORDER.forEach((k, i) => {
        s[k] = (w & (1 << i)) !== 0;
      });
    } catch {
      errors.push('Invalid flags query string');
    }
  }
  if (m) {
    const v = parseInt(m);
    if (v >= 0 && v <= 2) s.minaHeal = (v | 0) as 0 | 1 | 2; // "-0" parses to -0: same as 0
  }
  if (h) {
    const v = parseInt(h);
    if (v >= 0 && v <= 2) s.hammerShop = (v | 0) as 0 | 1 | 2;
  }
  if (ch) {
    const v = parseInt(ch);
    if (v === 0) s.character = 'soma';
    else if (v === 1) s.character = 'shanoa';
  }
  const hasQolKeys = QOL_QUERY_KEYS.some((k) => F.has(k));
  return { settings: s, hasQolKeys, errors };
}
