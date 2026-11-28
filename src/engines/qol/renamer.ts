// The ban renamer `#ti` (docs/re/qol-engine.md §4.1): banned items/souls get "[X]" in front of their name, squeezed
// into the existing slot. Reproduced with its quirks (stale vowel indices, slot truncation, terminator loss).

/** Name tables (file offsets) and their maximum name lengths, as passed by the original call sites. */
export const NAME_TABLE_WEAPONS = 0xf2d20;
export const NAME_TABLE_ARMOR = 0xf30e4;
export const NAME_TABLE_RED = 0xf3434;
export const NAME_TABLE_BLUE = 0xf37c8;
export const NAME_TABLE_YELLOW = 0xf3954;
export const EQUIPMENT_NAME_MAX = 14;
export const SOUL_NAME_MAX = 17;

const SCAN_LIMIT = 61440;
const PREFIX = '[X]';
const SUFFIX = '\x06\n';

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

/**
 * @param rom   working copy (modified in place)
 * @param base  file offset of the name table
 * @param flags sparse array, flags[k] = true renames entry k (entry = text between the k-th and (k+1)-th "01 00"
 *              marker). Its `length` (highest index + 1) bounds the marker scan, exactly as in the original.
 */
export function renameBanned(rom: Uint8Array, base: number, flags: boolean[], maxLen = EQUIPMENT_NAME_MAX): void {
  const markers: number[] = [];
  for (let m = 0; !(m > SCAN_LIMIT || markers.length > flags.length); m++) {
    if (rom[base + m] === 1 && rom[base + m + 1] === 0) markers.push(base + m);
  }
  const entries: Uint8Array[] = [];
  for (let k = 0; k + 1 < markers.length; k++) entries.push(rom.subarray(markers[k]!, markers[k + 1]!));

  flags.forEach((on, k) => {
    if (!on) return;
    const entry = entries[k];
    // The original spreads the missing entry into String.fromCharCode and throws here.
    if (entry === undefined) throw new TypeError('o[U] is not iterable (QoL ban renamer found no name entry)');
    const slot = entry.subarray(2);
    let name = latin1(slot).replace(/[\x00\x06\x0a]/g, '');
    const limit = Math.min(maxLen + SUFFIX.length, slot.length);
    let text = PREFIX + name + SUFFIX;
    if (text.length > limit) {
      name = name.replace(' ', ''); // first space only
      text = PREFIX + name + SUFFIX;
    }
    if (text.length > limit) {
      // Vowel positions of the current name; a vowel in last position goes to the front of the list, so it is
      // removed last, by its now stale index (docs/re/qol-engine.md §4.1 quirk).
      const vowels: number[] = [];
      const re = /[aeiou]/g;
      let v: RegExpExecArray | null;
      while ((v = re.exec(name)) !== null) {
        if (v.index === name.length - 1) vowels.unshift(v.index);
        else vowels.push(v.index);
      }
      while (vowels.length > 0) {
        const i = vowels.pop()!;
        name = name.slice(0, i) + name.slice(i + 1);
        text = PREFIX + name + SUFFIX;
        if (text.length <= limit) break;
      }
    }
    for (let i = 0; i < slot.length; i++) slot[i] = i < text.length ? text.charCodeAt(i) : 0;
  });
}
