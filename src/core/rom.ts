// ROM identity: the QoL page's CRC32 and Fuse's SimpleChecksum, and the clean-USA-ROM verdict.
// Neither original refuses a mismatching ROM: Fuse only warns, the QoL patcher does not check it at all (docs/re/qol-engine.md §2, docs/re/fuse-settings.md §8).

export const CLEAN_USA_CRC32 = 0x35536183;
/** Fuse's expected SimpleChecksum (`Ce().OQ`) as int32 = 0x8EC1D811. */
export const CLEAN_USA_FUSE_CHECKSUM = -1899898863;
/** Fuse reads every ROM into a fixed 8 MiB buffer (truncated or zero-padded). */
export const FUSE_ROM_SIZE = 0x800000;

let crcTable: Uint32Array | null = null;
function table(): Uint32Array {
  if (crcTable) return crcTable;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return (crcTable = t);
}

/** Standard reflected CRC-32 (poly 0xEDB88320, init/xorout 0xFFFFFFFF), unsigned. */
export function crc32(bytes: Uint8Array): number {
  const t = table();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Fuse's SimpleChecksum over its 8 MiB buffer: h = 0x12345678; h += (int8(b[i]) + 1) * (i + 1), int32
 * arithmetic (`ue`, pretty/fuse.js 5425-5436). Bytes past 8 MiB are ignored and missing bytes count as 0,
 * exactly like the copy into the fixed buffer.
 */
export function fuseChecksum(bytes: Uint8Array): number {
  let h = 0x12345678 | 0;
  const n = Math.min(bytes.length, FUSE_ROM_SIZE);
  for (let i = 0; i < n; i++) h = (h + Math.imul(((bytes[i]! << 24) >> 24) + 1, i + 1)) | 0;
  // Zero padding: each missing byte adds (0 + 1) * (i + 1) = i + 1, i.e. the sum n+1 .. FUSE_ROM_SIZE.
  for (let i = n; i < FUSE_ROM_SIZE; i++) h = (h + i + 1) | 0;
  return h;
}

export const hex32 = (v: number): string => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
export const crc32Hex = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');

export interface RomIdentity {
  size: number;
  /** Unsigned CRC32. */
  crc32: number;
  /** 8 lowercase hex digits (the QoL page shows the same digits, unpadded). */
  crc32Hex: string;
  /** Fuse's SimpleChecksum, int32. */
  fuseChecksum: number;
  /** "0x8EC1D811" style. */
  fuseChecksumHex: string;
  crc32Ok: boolean;
  fuseChecksumOk: boolean;
  /** Both checks match the clean Castlevania: Aria of Sorrow (USA) dump. */
  isCleanUsa: boolean;
  warnings: string[];
}

export function identifyRom(bytes: Uint8Array): RomIdentity {
  const c = crc32(bytes);
  const f = fuseChecksum(bytes);
  const crc32Ok = c === CLEAN_USA_CRC32;
  const fuseChecksumOk = f === CLEAN_USA_FUSE_CHECKSUM;
  const warnings: string[] = [];
  if (bytes.length !== FUSE_ROM_SIZE) {
    warnings.push(`ROM size is ${bytes.length} bytes; the clean USA ROM has ${FUSE_ROM_SIZE}. Fuse truncates or zero-pads to 8 MiB.`);
  }
  if (!crc32Ok || !fuseChecksumOk) {
    warnings.push(
      `This is not the clean Castlevania: Aria of Sorrow (USA) ROM (CRC32 ${crc32Hex(c)}, expected ${crc32Hex(CLEAN_USA_CRC32)}; ` +
        `Fuse checksum ${hex32(f)}, expected ${hex32(CLEAN_USA_FUSE_CHECKSUM)}). Fuse only warns; the QoL patcher does not check the ROM. The result may not match other players' ROMs or may not work.`,
    );
  }
  return {
    size: bytes.length,
    crc32: c,
    crc32Hex: crc32Hex(c),
    fuseChecksum: f,
    fuseChecksumHex: hex32(f),
    crc32Ok,
    fuseChecksumOk,
    isCleanUsa: crc32Ok && fuseChecksumOk,
    warnings,
  };
}
