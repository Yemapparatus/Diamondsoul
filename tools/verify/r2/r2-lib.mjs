// tools/verify/r2/r2-lib.mjs - shared helpers of the round-2 play-test verifier (tools/verify/r2/*).
// Independent readers of the ROM data the user's notes are about (weapon records, names, icons, string tables),
// written from the game's data layout (docs/re/fuse-logic.md 9 / 19, docs/re/aos-kb.md), not from the module code.
// The project's TypeScript is only loaded to BUILD ROMs and to read settings / links / presets (Vite SSR loader).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..', '..'));
export const GBA = 0x08000000;
export const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

/** Refuses an output directory inside the project (ROM-derived files stay in the scratchpad). */
export function outDir(dir) {
  if (!dir) throw new Error('--out <dir> is required (the scratchpad)');
  const abs = path.resolve(dir);
  const rel = path.relative(REPO, abs);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`refusing to write ROM-derived files inside the project: ${abs}`);
  fs.mkdirSync(abs, { recursive: true });
  return abs;
}

export async function loadProject() {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: REPO,
    configFile: path.join(REPO, 'vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const load = (m) => server.ssrLoadModule(m);
  return { load, close: () => server.close() };
}

// ------------------------------------------------------------------------------------------------ ROM readers
export const rd8 = (b, a) => b[a - GBA];
export const rd16 = (b, a) => b[a - GBA] | (b[a - GBA + 1] << 8);
export const rd32 = (b, a) => (rd16(b, a) | (rd16(b, a + 2) << 16)) >>> 0;

/** Weapon records: 59 x 28 bytes at 0x08505D3C (fuse-logic.md 9). */
export const WEAPONS = { table: 0x08505d3c, size: 28, count: 59, atk: 0x0a, attr: 0x10, icon: 0x02 };
/** u16 string id per global item id; English string pointer table. */
export const ITEM_STRINGS = 0x08506734;
export const STRINGS = 0x08506b38;
/** Item icon sheets: u32 pointer per 64 icons (the icon byte counts from 1). */
export const ICON_SHEETS = 0x084f1060;
/** Init_Player's starting-weapon immediate. */
export const START_WEAPON = 0x08014576;
/** The OP weapons of the user's note, by their vanilla names (checked against the clean ROM). */
export const OP_NAMES = ['Claimh Solais', 'Final Sword', 'Excalibur', 'Ascalon', 'Balmung', "Death's Sickle", 'Positron Rifle'];

/** The bytes of game string `ptr` (01 00 ... 06 0A) as text: ASCII, other codes as <xx>. */
export function strAt(b, ptr, max = 80) {
  if (ptr < GBA || ptr - GBA + 4 > b.length) return null;
  if (rd8(b, ptr) !== 1 || rd8(b, ptr + 1) !== 0) return null;
  let s = '';
  for (let k = 2; k < max; k++) {
    const c = rd8(b, ptr + k);
    if (c === 6 && rd8(b, ptr + k + 1) === 10) return s;
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c.toString(16)}>`;
  }
  return null;
}
/** Raw bytes of a game string including header and terminator (for byte-exact comparison). */
export function strBytes(b, ptr, max = 80) {
  const o = ptr - GBA;
  for (let k = 2; k < max; k++) if (b[o + k] === 6 && b[o + k + 1] === 10) return Buffer.from(b.subarray(o, o + k + 2));
  return null;
}
export const stringPtr = (b, sid) => rd32(b, STRINGS + sid * 4);

export function weapon(b, w) {
  const rec = WEAPONS.table + w * WEAPONS.size;
  const item = rd16(b, rec);
  const sid = rd16(b, ITEM_STRINGS + item * 2);
  const namePtrAt = STRINGS + sid * 4;
  const namePtr = rd32(b, namePtrAt);
  const icon = rd8(b, rec + WEAPONS.icon);
  const i = (icon - 1) & 0xff;
  const sheet = rd32(b, ICON_SHEETS + (i >> 6) * 4);
  const tile = sheet + 4 + ((i & 63) >> 3) * 1024 + (i & 7) * 64;
  return {
    id: w,
    rec,
    item,
    sid,
    namePtrAt,
    namePtr,
    name: strAt(b, namePtr),
    atk: rd8(b, rec + WEAPONS.atk),
    attr: rd16(b, rec + WEAPONS.attr),
    icon,
    tiles: [tile, tile + 512],
    record: Buffer.from(b.subarray(rec - GBA, rec - GBA + WEAPONS.size)),
  };
}
export const weapons = (b) => Array.from({ length: WEAPONS.count }, (_, w) => weapon(b, w));
export const tileBytes = (b, t) => Buffer.concat([Buffer.from(b.subarray(t[0] - GBA, t[0] - GBA + 64)), Buffer.from(b.subarray(t[1] - GBA, t[1] - GBA + 64))]);

/**
 * Compares weapon w of `rom` with the clean ROM on every field the user's note covers: attack, element / heavy bits,
 * name (pointer and the string bytes it points at), the icon tiles, and the whole 28-byte record.
 */
export function vanillaDiff(rom, clean, w) {
  const a = weapon(rom, w);
  const c = weapon(clean, w);
  const nameRom = a.namePtr >= GBA ? strBytes(rom, a.namePtr) : null;
  const nameClean = strBytes(clean, c.namePtr);
  return {
    id: w,
    name: a.name,
    vanillaName: c.name,
    atk: a.atk,
    vanillaAtk: c.atk,
    atkSame: a.atk === c.atk,
    attrSame: (a.attr & 0x21fe) === (c.attr & 0x21fe),
    attrWord: [hex(a.attr, 4), hex(c.attr, 4)],
    namePtrSame: a.namePtr === c.namePtr,
    nameBytesSame: !!nameRom && !!nameClean && nameRom.equals(nameClean),
    iconIdSame: a.icon === c.icon,
    iconSame: tileBytes(rom, a.tiles).equals(tileBytes(clean, c.tiles)),
    recordSame: a.record.equals(c.record),
    recordDiffOffsets: [...a.record].map((v, i) => (v !== c.record[i] ? i : -1)).filter((i) => i >= 0),
  };
}

/** Option block of the weapon module (weapon_kill.asm WO_*: flags, mode, npool, mask u16 @4, kill[12] @8). */
export function wkOptions(rom, optsAddr) {
  const o = optsAddr - GBA;
  return {
    flags: rom[o],
    mode: rom[o + 1],
    mask: rom[o + 4] | (rom[o + 5] << 8),
    kill: [...rom.subarray(o + 8, o + 8 + 12)],
  };
}

export const popcount = (v) => {
  let n = 0;
  for (let x = v >>> 0; x; x &= x - 1) n++;
  return n;
};

/** DiamondSoul hook table: installed frame-hook mask (header +0x14 = table of 16 hook pointers). */
export function installedHooks(rom) {
  const at = 0x087b0000;
  if (String.fromCharCode(...rom.subarray(at - GBA, at - GBA + 5)) !== 'DSOUL') return 0;
  const table = rd32(rom, at + 0x14);
  let mask = 0;
  for (let i = 0; i < 16; i++) if (rd32(rom, table + 4 * i)) mask |= 1 << i;
  return mask;
}

/** Montage of PNG screenshots (re-exported from the emulator lib). */
export async function montage(out, files, cols) {
  const { montage: m } = await import('../../emu/scripts/chaosDvd-lib.mjs');
  const ok = files.filter((f) => f && fs.existsSync(f));
  if (!ok.length) return null;
  return m(out, ok, Math.min(cols, ok.length));
}
