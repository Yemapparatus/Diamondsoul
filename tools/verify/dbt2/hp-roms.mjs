#!/usr/bin/env node
// tools/verify/dbt2/hp-roms.mjs - verifier: ROMs for the "every copy at 100 % HP" defaults. Builds, through the
// project's own code, test ROMs (gym on) with Double Headhunter, Double Balore (second round) and Second Julius ALL ON
// WITH NO PARAMETERS SET (the registry defaults), and prints what the defaults resolve to: the option blocks' HP words
// against the boss HP read independently from the final ROM's enemy table (0x080E9644 + id * 0x24 + 0x0C).
//   node tools/verify/dbt2/hp-roms.mjs --out <dir> [--base vanilla | CopperSoul2026:424242 ...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs, readOptions } from '../../emu/scripts/juliusTwin-lib.mjs';

const enemyHp = (rom, id) => rom.readUInt16LE(0x080e9644 - 0x08000000 + id * 0x24 + 0x0c);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const bases = [].concat(a.base ?? 'vanilla');
  const builds = bases.map((s) => {
    let f = s.split(':');
    if (f[0] === 'fuse') f = [`fuse:${f[1]}`, ...f.slice(2)];
    return { name: `hp-${f[0].replace(/[^\w-]+/g, '_')}${f[1] ? `-${f[1]}` : ''}`, base: f[0], seed: f[1] ? Number(f[1]) : undefined, mods: { doubleHeadhunter: {}, doubleBalore: {}, juliusTwin: {} } };
  });
  const metas = await buildRoms({ out: a.out, builds });
  for (const m of metas) {
    const rom = fs.readFileSync(m.file);
    const dh = readOptions(m.file, 'doubleHeadhunter', 'dh_opts', 0x18).bytes;
    const db = readOptions(m.file, 'doubleBalore', 'db_opts', 0x14).bytes;
    const jt = readOptions(m.file, 'juliusTwin', 'jt_opts', 0x1c).bytes;
    const r = {
      name: m.name,
      file: m.file,
      headhunter: { tableHp: enemyHp(rom, 0x6a), optMaxHp: dh.readUInt16LE(0x10), optCopyHp: dh.readUInt16LE(0x12) },
      balore: { tableHp: enemyHp(rom, 0x6d), optPct: db[1], optRound2Hp: db.readUInt16LE(6), optMaxHp: db.readUInt16LE(8) },
      julius: { tableHp: enemyHp(rom, 0x6e), flags: jt[0], threshold: jt.readUInt16LE(2), amount: jt.readUInt16LE(4) },
      spoiler: m.spoiler.filter((l) => /Headhunter|Balore|Julius/.test(l)).map((l) => l.trim().slice(0, 240)),
      warnings: m.warnings,
    };
    console.log(JSON.stringify(r, null, 1));
  }
}
