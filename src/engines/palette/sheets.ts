// The compressed sprite sheets a palette mod edits (docs/PALETTES.md "Sprite sheets").
//
// Some palette mods re-index pixels of LZ77-compressed sprite sheets so that the new colors land where they should.
// Re-compressed, such a sheet is a different stream from end to end, and that stream encodes Konami's whole sheet,
// so the mod's file (vendor/palettes/<mod>.sheets.json, made by tools/extract-palette-ips.mjs) carries only the
// decompressed bytes the mod changes. Here each sheet is decompressed from the player's clean ROM, edited, checked
// against the CRC32 the file records and written back into the room its stream has in the ROM: in place when every
// changed byte is a literal of the original stream (the stream keeps its size; most sheets only change one header
// byte), else compressed again (./lz77.ts), which must fit the room. Both ways the result decompresses to exactly the
// mod's sheet; only the compressed bytes may differ from the mod's own.

import { crc32 } from '../../core/rom';
import { lz77Compress, lz77Decompress, lz77Literals, Lz77Error } from './lz77';

export const GBA_ROM = 0x08000000;

export interface SheetEdit {
  /** ROM offset of the sheet's LZ77 stream. */
  readonly offset: number;
  /** Bytes the stream may take: the clean stream, padded to 4 bytes. */
  readonly room: number;
  /** Decompressed size. */
  readonly size: number;
  /** CRC32 of the clean ROM's decompressed sheet, and of the edited one. */
  readonly cleanCrc32: number;
  readonly crc32: number;
  /** The decompressed bytes the mod changes: [offset, bytes]. */
  readonly runs: ReadonlyArray<readonly [number, Uint8Array]>;
}

export class SheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SheetError';
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeBase64(s: string): Uint8Array {
  const clean = s.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0, bits = 0, o = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]!);
    if (v < 0) throw new SheetError('The sprite sheet file has bad base64.');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

const isHex8 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}$/.test(v);

/**
 * Reads a <mod>.sheets.json file. Returns null for the public-build stand-in (`"stub": true`); throws SheetError when
 * the file is not a sound sheets file.
 */
export function parseSheetEdits(bytes: Uint8Array): SheetEdit[] | null {
  let j: unknown;
  try {
    j = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new SheetError('The sprite sheet file is not JSON.');
  }
  if (!j || typeof j !== 'object') throw new SheetError('The sprite sheet file is not a sheets file.');
  const f = j as { stub?: unknown; sheets?: unknown };
  if (f.stub === true) return null;
  if (!Array.isArray(f.sheets)) throw new SheetError('The sprite sheet file has no sheets.');
  return f.sheets.map((s: unknown, k) => {
    const e = s as Record<string, unknown>;
    const ok =
      e && typeof e.address === 'string' && /^0x[0-9A-Fa-f]{8}$/.test(e.address) && Number.isInteger(e.room) && Number.isInteger(e.size) &&
      isHex8(e.cleanCrc32) && isHex8(e.crc32) && Array.isArray(e.runs);
    if (!ok) throw new SheetError(`Sheet ${k + 1} in the sprite sheet file is malformed.`);
    const size = e.size as number;
    const runs = (e.runs as unknown[]).map((r) => {
      if (!Array.isArray(r) || r.length !== 2 || !Number.isInteger(r[0]) || typeof r[1] !== 'string') throw new SheetError(`Sheet ${k + 1} in the sprite sheet file has a malformed run.`);
      const data = decodeBase64(r[1]);
      if (r[0] < 0 || r[0] + data.length > size) throw new SheetError(`Sheet ${k + 1} in the sprite sheet file has a run outside the sheet.`);
      return [r[0] as number, data] as const;
    });
    return {
      offset: parseInt(e.address as string, 16) - GBA_ROM,
      room: e.room as number,
      size,
      cleanCrc32: parseInt(e.cleanCrc32 as string, 16),
      crc32: parseInt(e.crc32 as string, 16),
      runs,
    };
  });
}

/** The rooms of the sheets' streams, [start, end) as ROM offsets, sorted. */
export function sheetRooms(edits: readonly SheetEdit[]): [number, number][] {
  return edits.map((e) => [e.offset, e.offset + e.room] as [number, number]).sort((a, b) => a[0] - b[0]);
}

export interface ApplySheetsResult {
  /** Sheets whose stream was patched in place (its literals). */
  inPlace: number;
  /** Sheets compressed again. */
  recompressed: number;
}

/**
 * Writes the edited sheets into `rom` (in place). `clean` is the clean ROM the sheets are read from (`rom` may be a
 * copy of it that another patch already changed outside the rooms). `pause` runs before each compression, so a
 * caller on the main thread can let the page breathe. Throws SheetError when a sheet does not match.
 */
export async function applySheetEdits(rom: Uint8Array, clean: Uint8Array, edits: readonly SheetEdit[], pause?: () => Promise<void>): Promise<ApplySheetsResult> {
  let inPlace = 0;
  let recompressed = 0;
  for (const e of edits) {
    const at = `0x${(e.offset + GBA_ROM).toString(16).toUpperCase()}`;
    let sheet: Uint8Array;
    let end: number;
    try {
      const d = lz77Decompress(clean, e.offset);
      sheet = d.data;
      end = d.end;
    } catch (err) {
      if (err instanceof Lz77Error) throw new SheetError(`The ROM has no sprite sheet at ${at}: ${err.message}`);
      throw err;
    }
    if (sheet.length !== e.size || crc32(sheet) !== e.cleanCrc32 || end - e.offset > e.room) throw new SheetError(`The sprite sheet at ${at} is not the one the palette mod edits.`);
    const edited = sheet.slice();
    for (const [o, data] of e.runs) edited.set(data, o);
    if (crc32(edited) !== e.crc32) throw new SheetError(`The edited sprite sheet at ${at} does not match the palette mod's.`);

    // In place: change the literals that hold the changed bytes, if they all are literals, and check the result.
    const literals = lz77Literals(clean, e.offset);
    let patched = false;
    if (e.runs.every(([o, data]) => data.every((_, k) => literals[o + k]! >= 0))) {
      const stream = clean.slice(e.offset, end);
      for (const [o, data] of e.runs) data.forEach((v, k) => (stream[literals[o + k]! - e.offset] = v));
      if (crc32(lz77Decompress(stream, 0).data) === e.crc32) {
        rom.set(stream, e.offset);
        inPlace++;
        patched = true;
      }
    }
    if (!patched) {
      await pause?.();
      const z = lz77Compress(edited);
      if (z.length > e.room) throw new SheetError(`The edited sprite sheet at ${at} does not fit its room (${z.length} > ${e.room} bytes).`);
      rom.set(clean.subarray(e.offset, e.offset + e.room), e.offset);
      rom.set(z, e.offset);
      recompressed++;
    }
  }
  return { inPlace, recompressed };
}
