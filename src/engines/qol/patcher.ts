// The patcher object: writer primitives plus the cross-feature state the original keeps on its `$M` instance.

import type { QolVendor } from './vendor';
import { QolWriter, u32 } from './writer';

export class QolPatcher extends QolWriter {
  /** Set by auto-equip with bans: [count, ids...] tables in the data region. */
  weaponBansAddr: number | null = null;
  armorBansAddr: number | null = null;
  soulBansAddr: number | null = null;
  /** Doppelganger changes the soul-ban code (it must look at both soul sets). */
  doppelgangerIsOn = false;
  soulSetStructAddr: number | null = null;
  startingStatsAddr: number | null = null;
  /** The clean ROM the Shanoa graphics are rebuilt from (QolVendor.shanoaBlobs): the caller's, else the input. */
  readonly source: Uint8Array;

  constructor(rom: Uint8Array, vendor: QolVendor, onTemplate?: (key: string) => void, source?: Uint8Array) {
    super(rom, vendor, onTemplate);
    this.source = source ?? rom;
    this.writeBanner();
  }

  get v(): QolVendor {
    return this.vendor;
  }

  /** `#x2`: the "patch applied" string in the data region and its string-table pointer (always written). */
  private writeBanner(): void {
    let at = 0;
    this.alloc('data', (a) => {
      at = a;
      this.seek(at);
      this.emit('#x2/0');
    });
    this.seek(0x08507888);
    this.write(u32(at));
  }

  /** `#Ql`: two zero bytes at 0x08051286, shared by save-heal, Mina and Hammer (docs/re/qol-engine.md §4). */
  sharedNop(): void {
    this.emitAt(0x08051286, '#Ql/0');
  }

  /** Named constant from the vendor sound tables (throws instead of silently looping over NaN). */
  sound(key: string): number {
    const v = this.vendor.soundTable[key];
    if (typeof v !== 'number') throw new Error(`QoL sound-table constant missing: ${key}`);
    return v;
  }

  soundPointer(key: string): number {
    const v = this.vendor.soundPointers[key];
    if (typeof v !== 'number') throw new Error(`QoL sound pointer missing: ${key}`);
    return v;
  }
}
