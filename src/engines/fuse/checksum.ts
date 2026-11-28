// ROM normalisation and Fuse's input checksum, as plain TypeScript.
//
// The core adapter computes the checksum with Fuse's own code (ue(Ce(), rom)); this copy exists for
// the worker client, whose FuseEngine.checksum() must answer synchronously on the main thread.
// tests/fuse-engine.test.ts proves both give the same value.

/** Fuse copies every input into a fixed 8 MiB buffer (docs/re/fuse-pipeline.md §3.1). */
export const FUSE_ROM_SIZE = 0x800000;

/** aosrando.SimpleChecksum$.OQ: the clean USA ROM (0x8EC1D811 as int32), docs/re/fuse-pipeline.md §4. */
export const FUSE_CLEAN_CHECKSUM = -1899898863;

/** Copy into the 8 MiB working buffer like the page's file-load handler: truncate or zero-pad silently. */
export function normalizeFuseRom(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(FUSE_ROM_SIZE);
  out.set(bytes.subarray(0, Math.min(bytes.length, FUSE_ROM_SIZE)));
  return out;
}

/** SimpleChecksum: h = 0x12345678; h += (int8(b[i]) + 1) * (i + 1), int32 arithmetic. */
export function fuseSimpleChecksum(buffer: Uint8Array): number {
  let h = 0x12345678;
  for (let i = 0; i < buffer.length; i++) h = (h + Math.imul(((buffer[i] << 24) >> 24) + 1, i + 1)) | 0;
  return h;
}

/** FuseEngine.checksum semantics: normalise to 8 MiB first, exactly as the page does on load. */
export function fuseChecksumOf(rom: Uint8Array): number {
  return fuseSimpleChecksum(rom.length === FUSE_ROM_SIZE ? rom : normalizeFuseRom(rom));
}

export function hex32(v: number): string {
  return '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
}
