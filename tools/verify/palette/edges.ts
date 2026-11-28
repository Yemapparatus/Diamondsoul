// Skeptic (palette): edge cases through generateCombined and the provider. Prints outcomes only.
// Usage: AOS_ROM=... vite-node tools/verify/palette/edges.ts
import fs from 'node:fs';
import crypto from 'node:crypto';
import type { CombinedSettings, FuseEngine } from '../../../src/engines/types';
import { applyCombinedPreset, generateCombined, identifyRom, parseShareUrl, encodeShareUrl, analyzeCompatibility, crc32 } from '../../../src/core';
import { createPaletteProvider, validatePalettePatch, PaletteError } from '../../../src/engines/palette/index';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { createQolEngine } from '../../../src/engines/qol/index';

const ROM = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const PATCH = new Uint8Array(fs.readFileSync('vendor/palettes/symphony-of-the-colors-v1.0.bps'));
const STUB = new Uint8Array(fs.readFileSync('vendor-stub/palettes/symphony-of-the-colors-v1.0.bps'));
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const ext = (p: string) => (fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null);
const D = 'C:/Users/Admin/Desktop/Coppersoul/';
const recolorBps = ext(D + 'Castlevania - AoS (USA) - Recolor by Jonata Guitar v1.02.bps');
const symIps = ext(D + 'Castlevania - AoS (USA) - Symphony of the Colors by JonataGuitar v1.0.ips');

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    const r = (await p) as { rom?: Uint8Array };
    return 'OK' + (r && r.rom ? ` crc ${crc32(r.rom).toString(16)} len ${r.rom.length}` : '');
  } catch (e) {
    const x = e as { code?: string; name?: string; message: string };
    return `${x.name}:${x.code ?? ''} ${x.message.slice(0, 170)}`;
  }
}

(async () => {
  const fuse: FuseEngine = await createFuseEngine({ bundleText: fs.readFileSync('vendor/fuse/aosrando-opt-bundle.js', 'utf8') });
  const qol = createQolEngine();
  const pal = createPaletteProvider({ loadBundled: async () => PATCH });
  const S = (id = 'CopperSoul2026', m?: (s: CombinedSettings) => void): CombinedSettings => {
    const s = applyCombinedPreset(id);
    s.palette = 'symphony';
    m?.(s);
    return s;
  };
  const E = { fuse, qol, palette: pal };
  const dirty = ROM.slice();
  dirty[0x500000]! ^= 0x40;
  const big = new Uint8Array(0x1000000);
  big.set(ROM);
  const short = ROM.slice(0, 0x7fffff);
  const symPatched = createPaletteProvider({ loadBundled: async () => PATCH });
  const patchedRom = await symPatched.patchedClean('symphony', ROM);
  console.log('non-clean input        :', await outcome(generateCombined(dirty, S(), E)));
  console.log('16 MiB (clean+zeros)   :', await outcome(generateCombined(big, S(), E)));
  console.log('8 MiB-1                :', await outcome(generateCombined(short, S(), E)));
  console.log('already-Symphony ROM   :', await outcome(generateCombined(patchedRom.slice(), S(), E)));
  console.log('relink + palette (no QoL):', await outcome(generateCombined(ROM, S('fuse:Normal', (s) => (s.patches = { mode: 'relink', objects: [{ name: 'x.o', bytes: new Uint8Array(16) }] })), E)));
  console.log('relink mode, 0 objects :', await outcome(generateCombined(ROM, S('fuse:Normal', (s) => (s.patches = { mode: 'relink', objects: [] })), E)));
  console.log('no provider            :', await outcome(generateCombined(ROM, S(), { fuse, qol })));
  console.log('stub as bundled        :', await outcome(generateCombined(ROM, S(), { fuse, qol, palette: createPaletteProvider({ loadBundled: async () => STUB }) })));
  const corrupt = PATCH.slice();
  corrupt[5000]! ^= 0x55;
  console.log('user corrupt BPS       :', await outcome(generateCombined(ROM, S(), { fuse, qol, palette: createPaletteProvider({ loadBundled: async () => STUB, userPatches: { symphony: corrupt } }) })));
  if (recolorBps) {
    console.log('user Recolor BPS (validate):', (() => { const v = validatePalettePatch('symphony', recolorBps); return v.ok ? 'accepted?!' : v.error.code + ' ' + v.error.message.slice(0, 140); })());
    console.log('user Recolor BPS (generate):', await outcome(generateCombined(ROM, S(), { fuse, qol, palette: createPaletteProvider({ userPatches: { symphony: recolorBps } }) })));
  }
  if (symIps) console.log('user Symphony IPS (validate):', (() => { const v = validatePalettePatch('symphony', symIps); return v.ok ? 'accepted?!' : v.error.code + ' ' + v.error.message.slice(0, 140); })());
  // Truncated user file / empty file / huge garbage
  console.log('user truncated BPS     :', (() => { const v = validatePalettePatch('symphony', PATCH.slice(0, 1000)); return v.ok ? 'accepted?!' : v.error.code; })());
  console.log('user empty file        :', (() => { const v = validatePalettePatch('symphony', new Uint8Array(0)); return v.ok ? 'accepted?!' : v.error.code; })());
  // User file equal bytes to bundled -> same output as bundled
  const a = await generateCombined(ROM, S(), E);
  const b = await generateCombined(ROM, S(), { fuse, qol, palette: createPaletteProvider({ userPatches: { symphony: PATCH.slice() } }) });
  console.log('user file == bundled output:', sha1(a.rom) === sha1(b.rom));
  // Determinism: same settings twice with the same (cached) provider; and input ROM untouched
  const before = sha1(ROM);
  const c = await generateCombined(ROM, S(), E);
  console.log('repeat deterministic   :', sha1(a.rom) === sha1(c.rom), 'input untouched:', sha1(ROM) === before, 'cached patched untouched:', crc32(await pal.patchedClean('symphony', ROM)).toString(16));
  // Both orders after each other with the same provider (cache must not be polluted by QoL / merge)
  const q1 = await generateCombined(ROM, S('CopperSoul2026', (s) => (s.order = 'qol-then-fuse')), E);
  const f1 = await generateCombined(ROM, S('CopperSoul2026', (s) => (s.order = 'fuse-then-qol')), E);
  console.log('order switch stable    :', sha1(f1.rom) === sha1(a.rom), 'crc q>f', crc32(q1.rom).toString(16), 'f>q', crc32(f1.rom).toString(16));
  // palette 'vanilla' explicit == undefined
  const v1 = await generateCombined(ROM, { ...S(), palette: 'vanilla' }, E);
  const v2 = await generateCombined(ROM, { ...S(), palette: undefined }, { fuse, qol });
  console.log('vanilla explicit == undefined:', sha1(v1.rom) === sha1(v2.rom), v1.spoiler === v2.spoiler);
  // share link round trip and odd values
  const url = encodeShareUrl(S());
  const rt = parseShareUrl(url);
  console.log('share url:', url.slice(0, 60) + '…', 'pal in url:', /[?&]pal=soc(&|$)/.test(url), 'round trip palette:', (rt as any).settings?.palette, 'warnings:', JSON.stringify((rt as any).warnings ?? []));
  for (const odd of ['pal=SOC', 'pal=', 'pal=symphony', 'pal=soc&pal=zzz', 'pal=zzz&pal=soc', 'palette=soc']) {
    const p = parseShareUrl(url.replace(/pal=soc/, odd)) as any;
    console.log(`  ${odd.padEnd(18)} -> palette=${p.settings?.palette} fuse.palette=${p.settings?.fuse?.options?.palette} warnings=${JSON.stringify(p.warnings ?? [])}`.slice(0, 260));
  }
  // compat: IPS + palette produces any note?
  const ipsS = S('CopperSoul2026', (s) => (s.patches = { mode: 'ips', before: [], after: [{ name: 'p.ips', bytes: new Uint8Array([80, 65, 84, 67, 72, 69, 79, 70]) }] }));
  console.log('compat ids IPS+palette :', analyzeCompatibility(ipsS).map((c) => `${c.id}(${c.severity})`).join(', '));
})();
