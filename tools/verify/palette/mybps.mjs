// Skeptic (palette): an independent BPS1 decoder written from the beat/Flips spec, with BigInt varints and a CRC32
// table of its own. Shares no code with src/engines/palette/bps.ts.
const T = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  T[n] = c;
}
export function crc(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = T[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export function decodeBps(src, patch) {
  let p = 0;
  const rd = () => patch[p++];
  const num = () => {
    let data = 0n;
    let shift = 1n;
    for (;;) {
      const x = BigInt(rd());
      data += (x & 0x7fn) * shift;
      if (x & 0x80n) break;
      shift <<= 7n;
      data += shift;
    }
    return Number(data);
  };
  const magic = String.fromCharCode(rd(), rd(), rd(), rd());
  if (magic !== 'BPS1') throw new Error('magic');
  const ssz = num();
  const tsz = num();
  const msz = num();
  p += msz;
  const end = patch.length - 12;
  const dv = new DataView(patch.buffer, patch.byteOffset, patch.byteLength);
  const sc = dv.getUint32(end, true);
  const tc = dv.getUint32(end + 4, true);
  const pc = dv.getUint32(end + 8, true);
  const out = new Uint8Array(tsz);
  let o = 0;
  let s = 0;
  let t = 0;
  const ops = [0, 0, 0, 0];
  const writes = []; // [start,end) of non-SourceRead commands
  while (p < end) {
    const d = num();
    const op = d % 4;
    const len = Math.floor(d / 4) + 1;
    ops[op]++;
    if (op !== 0) writes.push([o, o + len]);
    if (op === 0) {
      for (let i = 0; i < len; i++, o++) out[o] = src[o];
    } else if (op === 1) {
      for (let i = 0; i < len; i++) out[o++] = rd();
    } else if (op === 2) {
      const r = num();
      s += (r % 2 ? -1 : 1) * Math.floor(r / 2);
      for (let i = 0; i < len; i++) out[o++] = src[s++];
    } else {
      const r = num();
      t += (r % 2 ? -1 : 1) * Math.floor(r / 2);
      for (let i = 0; i < len; i++) out[o++] = out[t++];
    }
  }
  return { out, ssz, tsz, msz, sc, tc, pc, pcActual: crc(patch.subarray(0, patch.length - 4)), scActual: crc(src), tcActual: crc(out), finalO: o, ops, writes };
}
