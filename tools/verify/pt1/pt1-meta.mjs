#!/usr/bin/env node
// tools/verify/pt1/pt1-meta.mjs - gym target sidecar for a ROM the verifier did not build (e.g. a play-tested build
// from an earlier round): reads the ROM, writes <out>/<name>.json (gym targets, DS header) into the scratch dir only.
//   node tools/verify/pt1/pt1-meta.mjs --rom <file.gba> --out <scratch dir>
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../emu/scripts/gym-roms.mjs';
import { parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';
import { scratchDir } from './pt1-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const out = scratchDir(args.out);
const bytes = new Uint8Array(fs.readFileSync(args.rom));
const p = await loadProject();
try {
  const targets = p.gym.findGymTargets(bytes);
  const h = Buffer.from(bytes.subarray(0x7b0000, 0x7b0020));
  const meta = { name: args.name ?? path.basename(args.rom, '.gba'), source: path.resolve(args.rom), targets, header: { magic: h.subarray(0, 5).toString(), flags: h[7], bits: '0x' + h.readUInt32LE(8).toString(16), hash: '0x' + h.readUInt32LE(12).toString(16) } };
  const f = path.join(out, `${meta.name}.json`);
  fs.writeFileSync(f, JSON.stringify(meta, null, 1));
  console.log(f, JSON.stringify(meta.header), JSON.stringify(targets.find((t) => t.id === 'julius')));
} finally {
  await p.close();
}
