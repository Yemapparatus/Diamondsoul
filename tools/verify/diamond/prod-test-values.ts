// Skeptic: does a PRODUCTION run (diamondTest false) apply test-only parameter values of normal mods when the
// settings carry them (e.g. the desperation snake's reserved-block variant, which patches a vanilla site)?
import * as core from '../../../src/core';
import { makeEnv, sha1 } from './common';
export async function main(): Promise<number> {
  const env = await makeEnv();
  const base = core.applyCombinedPreset('CopperSoul2026');
  base.fuse.seed = 9;
  let d = core.setDiamondModEnabled({ enabled: true }, 'chaosDesperation', true);
  d = core.setDiamondParam(d, 'chaosDesperation', 'doubleChaos', 'staticBuffer');
  const prod = await env.gen({ ...base, diamond: d }, false);
  const stripped = core.compactDiamondSettings(core.normalizeDiamondSettings(d, { allowTest: false }));
  const prodStripped = await env.gen({ ...base, diamond: stripped }, false);
  const site = prod.rom.subarray(0x0a57f4, 0x0a57f8);
  const clean = env.clean.subarray(0x0a57f4, 0x0a57f8);
  console.log(`production run with the test-only choice: snake heap call ${Buffer.from(site).equals(Buffer.from(clean)) ? 'unchanged' : 'PATCHED'}; spoiler: ${prod.spoiler.split('\n').filter((l: string) => /desperation|TEST BUILD|layer:/.test(l)).map((l: string) => l.slice(0, 160)).join(' / ')}`);
  console.log(`file name ${prod.filename}; same ROM as with the test value stripped: ${sha1(prod.rom) === sha1(prodStripped.rom)}`);
  return 0;
}
