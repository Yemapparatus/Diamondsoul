// Skeptic check: CRC32s and spoiler header lines of the Node pipeline with the palette mod, to compare with the page.
// Usage: AOS_ROM=<clean rom> npx vite-node tools/verify/palette/node-crc.ts [presetId:seed:order ...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyCombinedPreset, crc32, crc32Hex, generateCombined, identifyRom } from '../../../src/core';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { createQolEngine } from '../../../src/engines/qol/index';
import { createPaletteProvider } from '../../../src/engines/palette/index';
import type { PatchOrder } from '../../../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const identity = identifyRom(rom);
const fuse = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
const qol = createQolEngine();
const palette = createPaletteProvider({ loadBundled: async (_mod, file) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', file))) });

const cases = process.argv.slice(2).length ? process.argv.slice(2) : ['fuse:SGLive2022:0:fq', 'IronSoul:77:qf', 'IronSoul:77:fq'];
for (const c of cases) {
  const parts = c.split(':');
  const order: PatchOrder = parts.pop() === 'qf' ? 'qol-then-fuse' : 'fuse-then-qol';
  const seed = Number(parts.pop());
  const id = parts.join(':');
  const base = applyCombinedPreset(id);
  const s = { ...base, fuse: { ...base.fuse, seed }, order, palette: 'symphony' as const };
  const r = await generateCombined(rom, s, { fuse, qol, palette }, { identity, presetId: id });
  const plain = await generateCombined(rom, { ...s, palette: undefined }, { fuse, qol }, { identity, presetId: id });
  const lines = r.spoiler.split('\n').filter((l) => /^Palette:|^Share link:|JonataGuitar/.test(l));
  console.log(JSON.stringify({ case: c, crc: crc32Hex(crc32(r.rom)), plainCrc: crc32Hex(crc32(plain.rom)), file: r.filename, plainFile: plain.filename, lines }, null, 1));
}
