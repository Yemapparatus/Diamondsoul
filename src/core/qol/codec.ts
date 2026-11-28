// The CopperSoul QoL patcher's share-link byte codec, reproduced exactly (docs/re/qol-options.md §6,
// docs/re/qol-engine.md §3.2; original functions WM / XM / KM / qM / Cl / H).

export const QOL_RLE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-';
const RLE_INDEX = new Map([...QOL_RLE_ALPHABET].map((c, i) => [c, i]));
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** `WM`: btoa over the bytes, then "+" -> "-", "/" -> "_", trailing "=" stripped. */
export function qolBase64url(bytes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]! & 255;
    const b = i + 1 < bytes.length ? bytes[i + 1]! & 255 : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! & 255 : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '=';
    out += i + 2 < bytes.length ? B64[n & 63]! : '=';
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** `XM`: run-length coding as `<ALPHABET[run]><char>` pairs; runs are capped at 63. */
export function qolRle(s: string): string {
  let n = '';
  let r = 1;
  for (let x = 0; x < s.length; x++) {
    let o = x + 1;
    // Literal port of the original loop: count while the next char repeats, stop at run 63.
    while (s[x] === s[o]) {
      r++;
      o++;
      if (r === QOL_RLE_ALPHABET.length - 1) break;
    }
    n += QOL_RLE_ALPHABET[r]! + s[x]!;
    r = 1;
    x = o - 1;
  }
  return n;
}

/** `KM`: inverse of qolRle. A trailing count without a character throws (the original calls undefined.repeat). */
export function qolUnRle(s: string): string {
  let n = '';
  for (let r = 0; r < s.length; r += 2) {
    const x = RLE_INDEX.get(s[r]!); // unknown count character: repeat(undefined) = ""
    const o = s[r + 1];
    if (o === undefined) throw new TypeError("Cannot read properties of undefined (reading 'repeat')");
    n += x === undefined ? '' : o.repeat(x);
  }
  return n;
}

/** WHATWG forgiving-base64 decode, i.e. what `atob` does in the browser (invalid input throws). */
function forgivingBase64Decode(input: string): Uint8Array {
  let data = input.replace(/[\t\n\f\r ]/g, '');
  if (data.length % 4 === 0) {
    if (data.endsWith('==')) data = data.slice(0, -2);
    else if (data.endsWith('=')) data = data.slice(0, -1);
  }
  if (data.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(data)) throw new Error('InvalidCharacterError: The string to be decoded is not correctly encoded.');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of data) {
    buf = (buf << 6) | B64_INDEX.get(ch)!;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

/** `qM`: base64url -> bytes ("-" -> "+", "_" -> "/", "=" padded to a multiple of 4, then atob). */
export function qolBase64urlDecode(s: string): Uint8Array {
  let d = s.replace(/-/g, '+').replace(/_/g, '/');
  while (d.length % 4 !== 0) d += '=';
  return forgivingBase64Decode(d);
}

/** `Cl`: "0" + base64url when that is strictly shorter than its RLE form, else "1" + RLE. */
export function encodeQolBytes(bytes: ArrayLike<number>): string {
  const b = qolBase64url(bytes);
  const r = qolRle(b);
  return b.length < r.length ? '0' + b : '1' + r;
}

/**
 * `H`: "1" -> un-RLE then base64url-decode, "0" -> base64url-decode. Any other first character returns the
 * rest of the string unchanged (an original quirk: callers then treat the characters as bytes). Throws on
 * malformed input exactly where the original throws.
 */
export function decodeQolBytes(s: string): Uint8Array | string {
  const rest = s.substring(1);
  if (s[0] === '1') return qolBase64urlDecode(qolUnRle(rest));
  if (s[0] === '0') return qolBase64urlDecode(rest);
  return rest;
}
