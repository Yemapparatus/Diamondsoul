#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/probe.mjs - VERIFIER probe: loads a stress savestate and prints Balore's entities
// (state, palette entry +0x2C, sprite palette byte +0x5A, flags +0x58, OAM attribute 2 palettes) and the four room
// palette entries. node probe.mjs --rom <gba> --state <file> [--run N]
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { baloreCensus, resources } from '../../emu/scripts/doubleBalore-spike-lib.mjs';
const A = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) A[process.argv[i].slice(2)] = process.argv[++i];
const emu = await AosEmu.start({ rom: path.resolve(A.rom), outDir: path.dirname(path.resolve(A.state)) });
await emu.loadState(path.resolve(A.state));
await emu.run(Number(A.run ?? 2));
const c = await baloreCensus(emu);
for (const e of c.entities) console.log(e.role.padEnd(10), e.addr.toString(16), 's' + e.state + '/' + e.sub, 'pal2c', e.pal2c.toString(16), 'f5a', e.f5a.toString(16), 'f58', e.f58.toString(16), 'f59', e.f59.toString(16), 'w18', e.w18.toString(16), 'uid', e.uid.toString(16), 'x', e.x, 'y', e.y);
const r = await resources(emu);
console.log(JSON.stringify(r.palettes));
const oam = await emu.readBytes(0x07000000, 1024);
const pals = {};
for (let i = 0; i < 128; i++) { const a0 = oam.readUInt16LE(i * 8); if (((a0 >> 8) & 3) === 2) continue; const p = oam.readUInt16LE(i * 8 + 4) >> 12; pals[p] = (pals[p] ?? 0) + 1; }
console.log('OAM palettes in use', JSON.stringify(pals));
await emu.close();
