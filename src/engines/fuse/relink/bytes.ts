// Byte access with the semantics of the original (armthumb.util.ByteArrayUtils$ByteArraySelection, a
// little-endian java.nio.ByteBuffer.wrap(arr, off, n)): out-of-range 16/32-bit access throws, 8-bit reads are
// plain signed array reads. Also the Java/Scala string and number helpers the relinker relies on.
import { indexOutOfBounds, numberFormat } from './errors';

function check(b: Uint8Array, o: number, n: number): void {
  // ByteBuffer.wrap(array, offset, length): offset < 0 or offset + length > array.length (int arithmetic).
  if (o < 0 || ((o + n) | 0) > b.length) throw indexOutOfBounds(`offset ${o} length ${n} in ${b.length}`);
}

/** getInt (LE), signed. */
export function rd32(b: Uint8Array, o: number): number {
  check(b, o, 4);
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
}

/** getShort (LE), sign-extended (the original's `Zd()`). */
export function rd16(b: Uint8Array, o: number): number {
  check(b, o, 2);
  return ((b[o] | (b[o + 1] << 8)) << 16) >> 16;
}

/** `Xf()`: signed byte, or undefined outside the array (Scala.js unchecked array read). */
export function rd8(b: Uint8Array, o: number): number | undefined {
  return o >= 0 && o < b.length ? (b[o] << 24) >> 24 : undefined;
}

export function wr32(b: Uint8Array, o: number, v: number): void {
  check(b, o, 4);
  b[o] = v;
  b[o + 1] = v >>> 8;
  b[o + 2] = v >>> 16;
  b[o + 3] = v >>> 24;
}

export function wr16(b: Uint8Array, o: number, v: number): void {
  check(b, o, 2);
  b[o] = v;
  b[o + 1] = v >>> 8;
}

/** ArrayOps.slice: clamps both ends, empty when to <= from. Returns a view (callers never mutate it). */
export function slice(b: Uint8Array, from: number, to: number): Uint8Array {
  const f = from > 0 ? from : 0;
  const t = to < b.length ? to : b.length;
  return t > f ? b.subarray(f, t) : new Uint8Array(0);
}

/** One char per byte, the byte sign-extended then masked to 16 bits (`an(65535 & byte)`). */
export function byteChar(byte: number): string {
  return String.fromCharCode(((byte << 24) >> 24) & 0xffff);
}

export function bytesToString(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += byteChar(b[i]);
  return s;
}

/** Character.digit for the chars that can occur here (ASCII; the 0xFF80.. chars from high bytes are not digits). */
function digit(c: number, radix: number): number {
  const d = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 90 ? c - 55 : c >= 97 && c <= 122 ? c - 87 : -1;
  return d < radix ? d : -1;
}

/** java.lang.Integer.parseInt(s, radix) as compiled by Scala.js (pretty/fuse.js 17552 `my`). */
export function parseJavaInt(s: string, radix: number): number {
  const n = s.length;
  if (n === 0 || radix < 2 || radix > 36) throw numberFormat(s);
  const c0 = s.charCodeAt(0);
  const neg = c0 === 45;
  const limit = neg ? 2147483648 : 2147483647;
  let i = neg || c0 === 43 ? 1 : 0;
  if (i >= n) throw numberFormat(s);
  let a = 0;
  for (; i !== n; i++) {
    const d = digit(s.charCodeAt(i), radix);
    a = a * radix + d;
    if (d === -1 || a > limit) throw numberFormat(s);
  }
  return neg ? -a | 0 : a | 0;
}

/** StringOps.toIntOption (pretty/fuse.js 15098 `_E` / 15086 `SE`). */
export function toIntOption(s: string): number | undefined {
  const n = s.length;
  if (n === 0) return undefined;
  const c0 = s.charCodeAt(0);
  const d0 = digit(c0, 10);
  if (n === 1) return d0 > -1 ? d0 : undefined;
  const run = (start: number, negateAtEnd: boolean): number | undefined => {
    let acc = start;
    for (let i = 1; ; i++) {
      if (i === n) return negateAtEnd ? (acc === -2147483648 ? undefined : -acc | 0) : acc;
      if (acc < -214748364) return undefined;
      const d = digit(s.charCodeAt(i), 10);
      if (d === -1 || (acc === -214748364 && d === 9)) return undefined;
      acc = (Math.imul(10, acc) - d) | 0;
    }
  };
  if (d0 > -1) return run(-d0 | 0, true);
  if (c0 === 43) return run(0, true);
  if (c0 === 45) return run(0, false);
  return undefined;
}

/** java.util.Formatter %X / %08X of an Int (two's complement, upper case). */
export function hexX(v: number, width = 0): string {
  return (v >>> 0).toString(16).toUpperCase().padStart(width, '0');
}

/** String.compareTo (UTF-16 code units). */
export function compareJavaStrings(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}
