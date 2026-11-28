// Ban-renamer stress: mutate the five name tables of a COPY of the real ROM (as an IPS "before" patch or a
// translation could) and compare ours vs the original with random / full ban lists. Usage: vite-node names.ts -- <n> <seed>
import fs from 'node:fs';
import { compare, counters, S, all, sfc32, subset, QOL_WEAPONS, QOL_ARMOR, QOL_RED_SOULS, QOL_BLUE_SOULS, QOL_YELLOW_SOULS } from './common';

const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const n = Number(process.argv[2] || 300);
const r = sfc32(Number(process.argv[3] || 0xbeef));
const TABLES = [0xf2d20, 0xf30e4, 0xf3434, 0xf37c8, 0xf3954];
const END = 0xf3c00;
const ALPH = 'aeiouAEIOU  bcdfghjklmnpqrstvwxyzBCDXYZ\'-.0123';
let fails = 0, throwsBoth = 0;
for (let i = 0; i < n; i++) {
  const x = rom.slice();
  const mode = r();
  // collect entries (marker positions) of the vanilla tables
  const markers: number[] = [];
  for (let p = TABLES[0]!; p < END; p++) if (x[p] === 1 && x[p + 1] === 0) markers.push(p);
  const nm = 1 + Math.floor(r() * 40);
  for (let k = 0; k < nm; k++) {
    const mi = Math.floor(r() * (markers.length - 1));
    const a = markers[mi]! + 2, b = markers[mi + 1]!;
    if (b <= a) continue;
    const kind = r();
    if (kind < 0.4) { // rewrite the name with random letters, keep 06 0A + padding
      const len = Math.floor(r() * (b - a + 1));
      for (let p = a; p < b; p++) x[p] = 0;
      for (let p = a; p < a + len && p < b; p++) x[p] = ALPH.charCodeAt(Math.floor(r() * ALPH.length));
      if (a + len + 1 < b && r() < 0.8) { x[a + len] = 6; x[a + len + 1] = 10; }
    } else if (kind < 0.6) { // single random byte (incl. control bytes / high latin1)
      const p = a + Math.floor(r() * (b - a));
      const pool = [0, 1, 6, 10, 0x20, 0x61, 0x65, 0x7a, 0x80, 0xe9, 0xff];
      x[p] = r() < 0.5 ? pool[Math.floor(r() * pool.length)]! : Math.floor(r() * 256);
    } else if (kind < 0.75) { // drop a marker (merges two entries)
      x[markers[mi + 1]!] = 0x41;
    } else if (kind < 0.85) { // insert a marker inside an entry (splits it)
      const p = a + Math.floor(r() * Math.max(1, b - a - 1));
      x[p] = 1; x[p + 1] = 0;
    } else { // all vowels / no vowels / spaces
      const ch = r() < 0.33 ? 'e' : r() < 0.5 ? 'x' : ' ';
      for (let p = a; p < b - 2; p++) x[p] = ch.charCodeAt(0);
    }
  }
  const full = mode < 0.3;
  const s = S({
    enableAutoEquipItems: r() < 0.8,
    enableWeaponBox: r() < 0.3,
    enableDoppelganger: r() < 0.2,
    character: r() < 0.15 ? 'shanoa' : 'soma',
    equipmentBans: full ? { weapons: all(QOL_WEAPONS), armor: all(QOL_ARMOR) } : { weapons: subset(r, QOL_WEAPONS), armor: subset(r, QOL_ARMOR) },
    soulBans: full ? { red: all(QOL_RED_SOULS), blue: all(QOL_BLUE_SOULS), yellow: all(QOL_YELLOW_SOULS) } : { red: subset(r, QOL_RED_SOULS), blue: subset(r, QOL_BLUE_SOULS), yellow: subset(r, QOL_YELLOW_SOULS) },
  });
  const d = compare(x, s);
  if (d) { fails++; if (fails <= 8) console.log(`FAIL #${i}: ${d}`); }
}
console.log(`DONE names n=${n} fails=${fails} bothThrew=${counters.bothThrew} last=${counters.lastThrow}`);
