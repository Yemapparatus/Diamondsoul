// Prints the in-ROM credit text (the header's credit pointer; 0x087BC000, 1 KiB since DS-BYTES-1) and the spoiler credits for a few DiamondSoul settings, to see
// whether every credited source of the mods that are on fits (design section 6: the header's credit string names the
// sources of the mods that are on).
import fs from 'node:fs';
import * as core from '../../../src/core';
import { diamondLayer } from '../../../src/engines/diamond/index';
import { allMods } from './common';
export async function main(): Promise<number> {
  const clean = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
  const cases: [string, any][] = [
    ['all mods (production)', allMods(false)],
    ['DiamondSoul test preset', core.applyDiamondPreset('test')],
    ['room effects alone', core.setDiamondBossParam(core.setDiamondModEnabled({ enabled: true }, 'roomEffects', true), 'roomEffects', 'bosses', 'death', 'windy')],
    ['enemy speed + room effects', core.setDiamondModEnabled(core.setDiamondBossParam(core.setDiamondModEnabled({ enabled: true }, 'roomEffects', true), 'roomEffects', 'bosses', 'death', 'windy'), 'enemySpeed', true)],
  ];
  let bad = 0;
  for (const [what, d] of cases) {
    const r = diamondLayer.apply(clean, d, { seed: 3, cleanRom: clean, fuse: core.applyCombinedPreset('CopperSoul2026').fuse, qol: null, test: false });
    const ptr = (r.rom[0x7b0010]! | (r.rom[0x7b0011]! << 8) | (r.rom[0x7b0012]! << 16) | (r.rom[0x7b0013]! << 24)) >>> 0;
    const raw = Buffer.from(r.rom.subarray(ptr - 0x08000000, ptr - 0x08000000 + 0x400));
    const text = raw.toString('latin1').replace(/\0+$/, '');
    const full = `DiamondSoul. ${r.credits.join('. ')}.`;
    const missing = r.credits.filter((c: string) => !text.includes(c));
    console.log(`${what}: in-ROM ${text.length} chars, full ${full.length} chars; credits missing from the ROM text: ${missing.length ? missing.map((c: string) => c.slice(0, 60)).join(' || ') : 'none'}`);
    if (missing.length) bad++;
  }
  return bad ? 1 : 0;
}
