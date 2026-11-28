// DiamondSoul engine errors. Every pre-check failure throws before anything is returned, so a mod is never applied
// partly (the half-written copy is discarded).

export type DiamondErrorCode =
  /** The input is smaller than the DiamondSoul block needs. */
  | 'ROM_TOO_SMALL'
  /** The DiamondSoul ROM block 0x087B0000-0x087CFFFF is not empty (an earlier DiamondSoul output, or another patch). */
  | 'DS_BLOCK_USED'
  /** A vanilla site holds other bytes than the module's EXPECT (an IPS patch or another tool changed it). */
  | 'SITE_CHANGED'
  /** A trampoline slot differs from the clean ROM. */
  | 'TRAMPOLINE_CHANGED'
  /** The frame-hook literal is not HPDisplayUpdate (another per-frame hook, e.g. Xanthus's XanHooks). */
  | 'FRAME_HOOK_TAKEN'
  /** A write outside the ranges layout.json gives the mod's modules (a bug in a mod). */
  | 'WRITE_OUTSIDE_ALLOCATION'
  /** A write to a vanilla site that no EXPECT entry describes (a bug in a mod). */
  | 'NO_EXPECT'
  /** Two mods wrote different bytes to the same vanilla site or trampoline. */
  | 'WRITE_CONFLICT'
  /** A module's templates are missing, were built for another layout, or are a public-build stub. */
  | 'TEMPLATES_MISSING'
  | 'NOT_INCLUDED'
  /** Unknown module, template, symbol or RNG tag (a bug in a mod). */
  | 'BAD_REFERENCE'
  /** A mod's own check refused the input (the message says why). */
  | 'MOD_PRECHECK'
  /** The in-ROM credit text does not fit its slot (a bug: tests/diamond-framework.test.ts checks every mod at once). */
  | 'CREDITS_TOO_LONG';

export class DiamondError extends Error {
  readonly code: DiamondErrorCode;
  /** The mod (or framework part) concerned, when known. */
  readonly mod: string | null;
  /** The GBA address concerned, when known. */
  readonly address: number | null;
  constructor(code: DiamondErrorCode, message: string, mod: string | null = null, address: number | null = null) {
    super(message);
    this.name = 'DiamondError';
    this.code = code;
    this.mod = mod;
    this.address = address;
  }
}

export const hex32 = (n: number): string => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
