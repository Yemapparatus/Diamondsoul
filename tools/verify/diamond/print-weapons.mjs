#!/usr/bin/env node
// VERIFIER helper: prints what the weapon-per-kill engine reads for every weapon (id, name, ATK = u8 at record +0x0A since DS-EMU-1; it was read as a u16)
// next to the record's raw bytes, so the attack field can be checked.   node print-weapons.mjs <rom.gba> [ids,...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
const server = await createServer({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const wk = await server.ssrLoadModule('/src/engines/diamond/mods/weaponPerKill.ts');
  const rom = new Uint8Array(fs.readFileSync(process.argv[2]));
  const want = process.argv[3] ? process.argv[3].split(',').map(Number) : null;
  for (const w of wk.readWeapons(rom)) {
    if (want && !want.includes(w.id)) continue;
    const rec = wk.WEAPON_TABLE - 0x08000000 + w.id * 0x1c;
    console.log(String(w.id).padStart(2), w.name.padEnd(28), String(w.atk).padStart(4), Buffer.from(rom.subarray(rec, rec + 0x1c)).toString('hex'));
  }
} finally {
  await server.close();
}
