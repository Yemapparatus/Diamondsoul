// Throwaway verifier script: does Fuse overwrite appended relink data without chaos=Double (and without a warning)?
import fs from 'node:fs';
import path from 'node:path';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { relink } from '../../../src/engines/fuse/relink/index';
import { normalizeFuseRom } from '../../../src/engines/fuse/checksum';

const ROOT = process.cwd();
const SP = process.env.SP as string;
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const rom = normalizeFuseRom(new Uint8Array(fs.readFileSync(process.env.AOS_ROM as string)));
const idx = JSON.parse(fs.readFileSync(path.join(SP, 'relink-cases/large/index.json'), 'utf8')) as Array<{ name: string; files: Array<{ path: string; name: string }> }>;

async function main(): Promise<void> {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/fuse-settings.json'), 'utf8')).presets as Record<string, Record<string, string>>;
  for (const caseName of ['large append free-8', 'large append free+4']) {
    const files = idx.find((c) => c.name === caseName)!.files.map((f) => ({ name: f.name, bytes: new Uint8Array(fs.readFileSync(f.path)) }));
    const rl = await relink(rom.slice(), files);
    for (const preset of ['Normal', 'CopperSoul2026']) {
      const e = await createFuseEngine({ bundleText, relink });
      const out = await e.generate({ rom, settings: { seed: 5, options: settings[preset] }, patches: { mode: 'relink', objects: files } });
      const start = 0x6511e8;
      const end = (rl.imageEnd! & 0x7ffffff);
      const ranges: Array<[number, number]> = [];
      for (let i = start; i < end; i++) {
        if (out.rom[i] !== rl.rom[i]) {
          if (ranges.length && ranges[ranges.length - 1][1] >= i - 16) ranges[ranges.length - 1][1] = i;
          else ranges.push([i, i]);
        }
      }
      const total = ranges.reduce((s, [a, b]) => s + b - a + 1, 0);
      console.log(`${caseName} / ${preset}: appended data 0x08${start.toString(16)}..0x08${end.toString(16)} (${end - start} B); bytes overwritten by Fuse: ~${total} in ${ranges.length} ranges: ${ranges.slice(0, 12).map(([a, b]) => `0x${(0x08000000 + a).toString(16)}-0x${(0x08000000 + b).toString(16)}`).join(', ')}`);
      console.log(`   warnings: ${JSON.stringify(out.warnings)}`);
    }
  }
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
