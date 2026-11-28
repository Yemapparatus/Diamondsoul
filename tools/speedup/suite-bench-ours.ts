// Throwaway micro-benchmark (docs/speedup/suite.md): unit costs of OUR engines as the tests call them.
// Usage: AOS_ROM=<clean rom> npx vite-node tools/speedup/suite-bench-ours.ts
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createFuseEngine } from '../../src/engines/fuse/index';
import { createQolEngine, defaultQolEngineSettings } from '../../src/engines/qol/index';
import { applyCombinedPreset, generateCombined, identifyRom, crc32 } from '../../src/core';

const ROOT = path.resolve(__dirname, '..', '..');
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const ms = (t: number) => (performance.now() - t).toFixed(0);

let t = performance.now();
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const fuse = await createFuseEngine({ bundleText });
console.log(`createFuseEngine (sha256 + base instance): ${ms(t)} ms`);

t = performance.now();
for (let i = 0; i < 3; i++) identifyRom(rom);
console.log(`identifyRom (crc32 + Fuse checksum) avg: ${((performance.now() - t) / 3).toFixed(0)} ms`);
t = performance.now();
for (let i = 0; i < 3; i++) crc32(rom);
console.log(`crc32 (ours) avg: ${((performance.now() - t) / 3).toFixed(0)} ms`);

for (const [label, options] of [['default', {}], ['music=RandomHV', { music: 'RandomHV' }]] as const) {
  const times: string[] = [];
  for (let i = 0; i < 2; i++) {
    t = performance.now();
    await fuse.generate({ rom, settings: { seed: i, options: options as Record<string, string> } });
    times.push(ms(t));
  }
  console.log(`fuse.generate ${label} (fresh instance each): ${times.join(', ')} ms`);
}

const qol = createQolEngine();
t = performance.now();
for (let i = 0; i < 5; i++) qol.patch(rom, defaultQolEngineSettings());
console.log(`qol.patch defaults avg: ${((performance.now() - t) / 5).toFixed(0)} ms`);

const engines = { fuse, qol: createQolEngine() };
for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
  const s = { ...applyCombinedPreset('CopperSoul2026'), order };
  s.fuse.seed = 0;
  t = performance.now();
  await generateCombined(rom, s, engines as never);
  console.log(`generateCombined CopperSoul2026 seed 0 ${order}: ${ms(t)} ms`);
}
const m = process.memoryUsage();
console.log(`rss ${(m.rss / 1048576).toFixed(0)} MiB`);
