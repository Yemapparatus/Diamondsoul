// Skeptic (palette): our applier vs my independent decoder, on the real patch + fuzzed/corrupted variants.
// Usage: vite-node tools/verify/palette/bps-cross.ts -- <rangesOut.json>  (AOS_ROM set). Writes only offsets.
import fs from 'node:fs';
import crypto from 'node:crypto';
// @ts-ignore plain JS
import { decodeBps, crc } from './mybps.mjs';
import { applyBps, BpsError } from '../../../src/engines/palette/bps';
import { checkPalettePatch, validatePalettePatch, createPaletteProvider, PaletteError } from '../../../src/engines/palette/index';
import { crc32 } from '../../../src/core/rom';

const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const patch = new Uint8Array(fs.readFileSync('vendor/palettes/symphony-of-the-colors-v1.0.bps'));
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const hx = (n: number) => (n >>> 0).toString(16);
const mine = decodeBps(rom, patch);
console.log('mine', {
  ssz: hx(mine.ssz), tsz: hx(mine.tsz), msz: mine.msz, sc: hx(mine.sc), tc: hx(mine.tc), pc: hx(mine.pc),
  pcActual: hx(mine.pcActual), scActual: hx(mine.scActual), tcActual: hx(mine.tcActual), finalO: hx(mine.finalO), ops: mine.ops,
});
const ours = applyBps(rom, patch);
console.log('ours tcrc', hx(crc32(ours.target)), 'byte-identical to mine:', sha(ours.target) === sha(mine.out));
console.log('written ranges ours', ours.written.length, 'mine(non-SR cmds)', mine.writes.length);
for (const b of [rom, patch, ours.target, new Uint8Array(0), Uint8Array.from([1, 2, 3])]) if (crc(b) !== crc32(b)) throw new Error('crc mismatch');
let changed = 0;
const ranges: [number, number][] = [];
for (let i = 0; i < rom.length; i++)
  if (rom[i] !== mine.out[i]) {
    changed++;
    const l = ranges[ranges.length - 1];
    if (l && l[1] === i) l[1] = i + 1;
    else ranges.push([i, i + 1]);
  }
console.log('changed bytes', changed, 'diff runs', ranges.length, 'first', hx(0x08000000 + ranges[0]![0]), 'last end', hx(0x08000000 + ranges[ranges.length - 1]![1]));
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ ranges, writes: mine.writes }));

let seed = 12345;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const refoot = (p: Uint8Array) => {
  const q = p.slice();
  const c = crc32(q.subarray(0, q.length - 4));
  q[q.length - 4] = c & 255; q[q.length - 3] = (c >>> 8) & 255; q[q.length - 2] = (c >>> 16) & 255; q[q.length - 1] = (c >>> 24) & 255;
  return q;
};
const outcomes: Record<string, number> = {};
let silentWrong = 0;
for (let k = 0; k < 400; k++) {
  const q = patch.slice();
  const at = 4 + Math.floor(rnd() * (patch.length - 16));
  q[at]! ^= 1 + Math.floor(rnd() * 255);
  let res = 'ok';
  try {
    const r = applyBps(rom, refoot(q));
    if (sha(r.target) !== sha(mine.out)) { silentWrong++; res = 'ok-but-different'; }
  } catch (e) {
    res = e instanceof BpsError ? e.code : 'THROW:' + (e as Error).constructor.name + ':' + (e as Error).message.slice(0, 60);
  }
  outcomes[res] = (outcomes[res] ?? 0) + 1;
}
console.log('fuzz (CRC re-footed) outcomes', outcomes, 'silentWrong', silentWrong);
const codeOf = (fn: () => unknown) => {
  try { fn(); return 'ok'; } catch (e) { return e instanceof BpsError ? e.code : e instanceof PaletteError ? 'P:' + e.code : 'THROW:' + (e as Error).message.slice(0, 100); }
};
const tr: Record<string, string> = {};
for (const L of [0, 3, 4, 5, 10, 15, 16, 17, 100, patch.length - 13, patch.length - 12, patch.length - 1]) tr[L] = codeOf(() => applyBps(rom, L >= 4 ? refoot(patch.slice(0, L)) : patch.slice(0, L)));
console.log('truncations', tr);
const dirty = rom.slice();
dirty[0x1234]! ^= 1;
const big = new Uint8Array(0x1000000);
big.set(rom);
console.log('dirty src', codeOf(() => applyBps(dirty, patch)));
console.log('16MiB src', codeOf(() => applyBps(big, patch)));
console.log('patched as src', codeOf(() => applyBps(mine.out, patch)));
console.log('lying sourceCrc32 opt', codeOf(() => applyBps(dirty, patch, { sourceCrc32: 0x35536183 })));
console.log('check real', codeOf(() => checkPalettePatch('symphony', patch)));
console.log('check empty', codeOf(() => checkPalettePatch('symphony', new Uint8Array(0))));
console.log('check stub', codeOf(() => checkPalettePatch('symphony', new Uint8Array(fs.readFileSync('vendor-stub/palettes/symphony-of-the-colors-v1.0.bps')))));
const forged = patch.slice();
forged[70000]! ^= 0x01;
const v = validatePalettePatch('symphony', refoot(forged));
console.log('forged mid-byte apply:', codeOf(() => applyBps(rom, refoot(forged))), '| picker validate (no ROM):', v.ok ? 'accepted' : v.error.code);
(async () => {
  const prov = createPaletteProvider({ userPatches: { symphony: refoot(forged) } });
  try { await prov.patchedClean('symphony', rom); console.log('provider forged: ok?!'); } catch (e) { console.log('provider forged:', (e as PaletteError).code, (e as Error).message.slice(0, 140)); }
  const prov2 = createPaletteProvider({ userPatches: { symphony: patch } });
  try { await prov2.patchedClean('symphony', big); console.log('16MiB ok?!'); } catch (e) { console.log('provider 16MiB:', (e as PaletteError).code, (e as Error).message.slice(0, 140)); }
  try { await prov2.patchedClean('symphony', dirty); console.log('dirty ok?!'); } catch (e) { console.log('provider dirty:', (e as PaletteError).code, (e as Error).message.slice(0, 140)); }
  try { const r = await prov2.patchedClean('symphony', dirty, { sourceCrc32: 0x35536183 }); console.log('provider lying crc: returned', hx(crc32(r))); } catch (e) { console.log('provider lying crc:', (e as PaletteError).code, (e as Error).message.slice(0, 160)); }
})();
