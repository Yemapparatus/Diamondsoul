// Skeptic (palette): the merge rule against an independent oracle on fresh presets / seeds / orders / Fuse palette
// modes / QoL graphics options / IPS before+after patches. Nothing derived from the ROM is written to disk.
// Usage: AOS_ROM=... vite-node tools/verify/palette/merge-oracle.ts -- [configFilter]
//
// Oracle (does not reuse src/engines/palette/merge.ts):
//   D      = bytes where my own BPS decoder's output differs from the clean ROM; DW = their aligned 16-bit words.
//   plain  = generateCombined(settings), pal = generateCombined(settings + palette 'symphony').
//   Footprints, computed by running the stages on BOTH the clean ROM and the patched clean ROM:
//     Fuse  : a word is Fuse's when Fuse(X)[w] != X[w] for X = its clean input or the same input built from the patched
//             ROM (input-dependent writes such as the palette shuffle are therefore Fuse's even where clean==out).
//     QoL   : same with QoL.
//     IPS   : every offset an IPS record (before or after) covers, parsed here.
//   Expectation for each byte i:
//     i outside DW                     -> pal[i] == plain[i]
//     word in a footprint              -> pal == plain (the other layer wins), unless the word is in the Fuse palette
//                                         shuffle and Fuse(clean) left it clean: counted as "shuffle-identity" (design)
//     word in no footprint             -> pal == patched (the mod's color)
//   Markers 0x701400..0x70142F equal.
import fs from 'node:fs';
import crypto from 'node:crypto';
// @ts-ignore plain JS
import { decodeBps } from './mybps.mjs';
import type { Bytes, CombinedSettings, FuseEngine, NamedFile, QolSettings } from '../../../src/engines/types';
import { applyCombinedPreset, generateCombined, identifyRom, COMBINED_PRESETS } from '../../../src/core';
import { createPaletteProvider } from '../../../src/engines/palette/index';
import { createFuseEngine } from '../../../src/engines/fuse/index';
import { createQolEngine } from '../../../src/engines/qol/index';

const ROM = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const PATCH = new Uint8Array(fs.readFileSync('vendor/palettes/symphony-of-the-colors-v1.0.bps'));
const PATCHED: Uint8Array = decodeBps(ROM, PATCH).out;
const identity = identifyRom(ROM);
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
const hx = (n: number) => '0x' + (0x08000000 + n).toString(16);
const DW: number[] = [];
for (let h = 0; h < ROM.length; h += 2) if (ROM[h] !== PATCHED[h] || ROM[h + 1] !== PATCHED[h + 1]) DW.push(h);
const inDW = new Uint8Array(ROM.length);
for (const h of DW) inDW[h] = inDW[h + 1] = 1;

// ---- IPS helpers (own) ----
type Rec = { off: number; data: number[] } | { off: number; rle: number; val: number };
function ips(recs: Rec[]): Uint8Array {
  const o: number[] = [...Buffer.from('PATCH')];
  for (const r of recs) {
    o.push((r.off >> 16) & 255, (r.off >> 8) & 255, r.off & 255);
    if ('data' in r) o.push((r.data.length >> 8) & 255, r.data.length & 255, ...r.data);
    else o.push(0, 0, (r.rle >> 8) & 255, r.rle & 255, r.val);
  }
  o.push(...Buffer.from('EOF'));
  return Uint8Array.from(o);
}
function ipsOffsets(p: Uint8Array): Set<number> {
  const s = new Set<number>();
  let i = 5;
  while (i + 3 <= p.length) {
    if (p[i] === 0x45 && p[i + 1] === 0x4f && p[i + 2] === 0x46 && (i + 3 === p.length || i + 6 === p.length)) break;
    const off = (p[i]! << 16) | (p[i + 1]! << 8) | p[i + 2]!;
    const size = (p[i + 3]! << 8) | p[i + 4]!;
    i += 5;
    if (size === 0) {
      const n = (p[i]! << 8) | p[i + 1]!;
      for (let k = 0; k < n; k++) s.add(off + k);
      i += 3;
    } else {
      for (let k = 0; k < size; k++) s.add(off + k);
      i += size;
    }
  }
  return s;
}
function applyIps(rom: Uint8Array, p: Uint8Array): Uint8Array {
  const out = rom.slice();
  let i = 5;
  while (i + 3 <= p.length) {
    if (p[i] === 0x45 && p[i + 1] === 0x4f && p[i + 2] === 0x46 && (i + 3 === p.length || i + 6 === p.length)) break;
    const off = (p[i]! << 16) | (p[i + 1]! << 8) | p[i + 2]!;
    const size = (p[i + 3]! << 8) | p[i + 4]!;
    i += 5;
    if (size === 0) {
      const n = (p[i]! << 8) | p[i + 1]!;
      out.fill(p[i + 2]!, off, off + n);
      i += 3;
    } else {
      out.set(p.subarray(i, i + size), off);
      i += size;
    }
  }
  return out;
}

// ---- engines ----
let fuse: FuseEngine; // caching wrapper (copies out), used by generateCombined and the oracle alike
const qol = createQolEngine();
const palette = createPaletteProvider({ loadBundled: async () => PATCH });
const fuseCache = new Map<string, Promise<Awaited<ReturnType<FuseEngine['generate']>>>>();
function caching(inner: FuseEngine): FuseEngine {
  return {
    get version() { return inner.version; },
    get bundleSha256() { return inner.bundleSha256; },
    checksum: (r) => inner.checksum(r),
    async generate(req) {
      const p0 = req.patches ?? { mode: 'none' as const };
      const key = `${sha1(req.rom)}|${req.settings.seed}|${JSON.stringify(req.settings.options)}|${p0.mode === 'ips' ? p0.before.map((f) => sha1(f.bytes)).join(',') + '/' + p0.after.map((f) => sha1(f.bytes)).join(',') : p0.mode}`;
      let p = fuseCache.get(key);
      if (!p) fuseCache.set(key, (p = inner.generate(req)));
      const r = await p;
      return { ...r, rom: r.rom.slice(), spoiler: [...r.spoiler], warnings: [...r.warnings] };
    },
  };
}
async function fuseRun(input: Bytes, s: CombinedSettings, patches: CombinedSettings['patches']) {
  return fuse.generate({ rom: input, settings: s.fuse, patches });
}

interface Cfg {
  name: string;
  s: CombinedSettings;
}
function preset(id: string, seed: number, order: CombinedSettings['order'], mut?: (s: CombinedSettings) => void): CombinedSettings {
  const s = applyCombinedPreset(id);
  s.fuse.seed = seed;
  s.order = order;
  mut?.(s);
  return s;
}
function fuseOpts(id: string) {
  return applyCombinedPreset(id).fuse.options;
}
const qolAll = (q: QolSettings): QolSettings => ({
  ...q,
  muteBGM: true,
  character: 'shanoa',
  enableDoppelganger: true,
  enableWeaponBox: true,
  enableRevealBestiary: true,
  enableDownToSave: true,
  enableSoftcore: true,
  enableHODQuicksave: true,
  startingStats: { hp: 999, mp: 300, str: 40, con: 40, int: 40, lck: 40 },
});

// Synthetic IPS patches. A = before: real colour changes on mod words + one gameplay-ish byte far from the mod.
const somaColor = 0x2097f0; // in Soma's palette (mod changes it)
const pickWords = DW.filter((h) => h >= 0x548588 && h < 0x548588 + 0x40);
const ipsBefore = ips([{ off: pickWords[0]!, data: [0x1f, 0x00, 0xe0, 0x03] }]); // 2 words: pure red / green
// B = after: a record that rewrites 32 bytes of mod words with their CLEAN values (as IPS tools do when a record spans
// unchanged bytes), plus the Soma palette word with its clean value.
const cleanRun = (off: number, n: number) => Array.from(ROM.subarray(off, off + n));
const ipsAfterClean = ips([
  { off: 0x548588 + 0x20, data: cleanRun(0x548588 + 0x20, 32) },
  { off: somaColor, data: cleanRun(somaColor, 2) },
]);
const file = (name: string, bytes: Uint8Array): NamedFile => ({ name, bytes });
const extFile = (p: string) => (fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null);
const recolorIps = extFile('C:/Users/Admin/Desktop/Coppersoul/Castlevania - AoS (USA) - Recolor by Jonata Guitar v1.02.ips');
const symIps = extFile('C:/Users/Admin/Desktop/Coppersoul/Castlevania - AoS (USA) - Symphony of the Colors by JonataGuitar v1.0.ips');
const csIps = extFile('C:/Users/Admin/Desktop/Coppersoul/coppersoul_qol_1.0.ips');

const CFGS: Cfg[] = [
  { name: 'CopperSoul2024 s17 F>Q', s: preset('CopperSoul2024', 17, 'fuse-then-qol') },
  { name: 'CopperSoul2024 s-123456 Q>F', s: preset('CopperSoul2024', -123456, 'qol-then-fuse') },
  { name: 'IronSoul s99 Q>F', s: preset('IronSoul', 99, 'qol-then-fuse') },
  { name: 'fuse:SpicyNormal(Mode2) s8 Fuse-only', s: preset('fuse:SpicyNormal', 8, 'fuse-then-qol') },
  { name: 'SpicyNormal+CS QoL s8 F>Q', s: preset('CopperSoul2026', 8, 'fuse-then-qol', (s) => (s.fuse.options = { ...fuseOpts('fuse:SpicyNormal') })) },
  { name: 'SpicyNormal+CS QoL s8 Q>F', s: preset('CopperSoul2026', 8, 'qol-then-fuse', (s) => (s.fuse.options = { ...fuseOpts('fuse:SpicyNormal') })) },
  { name: 'fuse:Normal palette=Mode1 s21 Fuse-only', s: preset('fuse:Normal', 21, 'fuse-then-qol', (s) => (s.fuse.options = { ...s.fuse.options, palette: 'Mode1' })) },
  { name: 'Normal Harsh + CS QoL s21 Q>F', s: preset('CopperSoul2026', 21, 'qol-then-fuse', (s) => (s.fuse.options = { ...fuseOpts('fuse:Normal'), palette: 'Harsh' })) },
  { name: 'Dracula(Mode1.5) + QoL all/Shanoa/Doppel s31 F>Q', s: preset('CopperSoul2026', 31, 'fuse-then-qol', (s) => ((s.fuse.options = { ...fuseOpts('fuse:SGLive2024_Dracula') }), (s.qol = qolAll(s.qol!)))) },
  { name: 'Dracula(Mode1.5) + QoL all/Shanoa/Doppel s31 Q>F', s: preset('CopperSoul2026', 31, 'qol-then-fuse', (s) => ((s.fuse.options = { ...fuseOpts('fuse:SGLive2024_Dracula') }), (s.qol = qolAll(s.qol!)))) },
  { name: 'CS2026 + IPS before(colors)/after(clean values) s5 F>Q', s: preset('CopperSoul2026', 5, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [file('a.ips', ipsBefore)], after: [file('b.ips', ipsAfterClean)] })) },
  { name: 'CS2026 + IPS before/after s5 Q>F', s: preset('CopperSoul2026', 5, 'qol-then-fuse', (s) => (s.patches = { mode: 'ips', before: [file('a.ips', ipsBefore)], after: [file('b.ips', ipsAfterClean)] })) },
  { name: 'fuse:Normal + IPS after(clean values) s5 Fuse-only', s: preset('fuse:Normal', 5, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [], after: [file('b.ips', ipsAfterClean)] })) },
];
if (recolorIps) CFGS.push({ name: 'fuse:Normal + Recolor v1.02 IPS after s6 Fuse-only', s: preset('fuse:Normal', 6, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [], after: [file('recolor.ips', recolorIps)] })) });
if (recolorIps) CFGS.push({ name: 'fuse:Normal + Recolor v1.02 IPS before s6 Fuse-only', s: preset('fuse:Normal', 6, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [file('recolor.ips', recolorIps)], after: [] })) });
if (symIps) CFGS.push({ name: 'fuse:Normal + Symphony IPS after s6 Fuse-only', s: preset('fuse:Normal', 6, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [], after: [file('sym.ips', symIps)] })) });
if (csIps) CFGS.push({ name: 'CS2026 + coppersoul_qol_1.0.ips after s6 F>Q', s: preset('CopperSoul2026', 6, 'fuse-then-qol', (s) => (s.patches = { mode: 'ips', before: [], after: [file('cs.ips', csIps)] })) });

if (process.argv[2] === 'allpresets') {
  CFGS.length = 0;
  let k = 0;
  for (const p of COMBINED_PRESETS) {
    const seed = 1000 + 37 * k++;
    CFGS.push({ name: `${p.id} s${seed} ${p.id.startsWith('fuse:') ? 'Fuse-only' : 'F>Q'}`, s: preset(p.id, seed, 'fuse-then-qol') });
    if (!p.id.startsWith('fuse:')) CFGS.push({ name: `${p.id} s${seed} Q>F`, s: preset(p.id, seed, 'qol-then-fuse') });
    else CFGS.push({ name: `${p.id}+CS QoL s${seed} Q>F`, s: preset('CopperSoul2026', seed, 'qol-then-fuse', (s) => (s.fuse.options = { ...fuseOpts(p.id) })) });
  }
}
const MARK: [number, number] = [0x701400, 0x701430];

async function run(c: Cfg) {
  const t0 = Date.now();
  const s = c.s;
  const plain = await generateCombined(ROM, s, { fuse, qol }, { identity });
  const pal = await generateCombined(ROM, { ...s, palette: 'symphony' }, { fuse, qol, palette }, { identity });
  const A = plain.rom;
  const B = pal.rom;
  const q = s.qol;
  const qf = s.order === 'qol-then-fuse' && q;
  // Footprints
  const fp = new Uint8Array(ROM.length); // 1 = Fuse, 2 = QoL, 4 = IPS, 8 = Fuse palette shuffle identity on clean
  const qClean = q ? qol.patch(ROM, q) : ROM;
  const qPatched = q ? qol.patch(PATCHED, q) : PATCHED;
  if (q) for (const h of DW) for (const j of [h, h + 1]) if (qClean[j] !== ROM[j] || qPatched[j] !== PATCHED[j]) fp[h] |= 2;
  const fuseIn0 = qf ? qClean : ROM;
  const fuseIn1 = qf ? qPatched : PATCHED;
  // Fuse applies IPS-before to its input; compare against the input after IPS-before so IPS bytes are not "Fuse's".
  let pre0 = fuseIn0, pre1 = fuseIn1;
  const ipsSet = new Set<number>();
  if (s.patches.mode === 'ips') {
    for (const f of s.patches.before) { pre0 = applyIps(pre0, f.bytes); pre1 = applyIps(pre1, f.bytes); ipsOffsets(f.bytes).forEach((x) => ipsSet.add(x)); }
    for (const f of s.patches.after) ipsOffsets(f.bytes).forEach((x) => ipsSet.add(x));
  }
  const f0 = (await fuseRun(fuseIn0, s, s.patches)).rom;
  const f1 = (await fuseRun(fuseIn1, s, s.patches)).rom;
  const shuffle = s.fuse.options.palette && s.fuse.options.palette !== 'Vanilla';
  for (const h of DW) for (const j of [h, h + 1]) {
    if (ipsSet.has(j)) fp[h] |= 4;
    if (f0[j] !== pre0[j] || f1[j] !== pre1[j]) fp[h] |= 1;
  }
  if (shuffle) for (const h of DW) if (fp[h] & 1 && f0[h] === pre0[h] && f0[h + 1] === pre0[h + 1]) fp[h] |= 8;

  let outside = 0, layerChanged = 0, notApplied = 0, shuffleIdentity = 0, ipsOverwritten = 0, qolOverwritten = 0, fuseOverwritten = 0;
  const ex: string[] = [];
  for (let i = 0; i < A.length; i++) if (!inDW[i] && A[i] !== B[i]) { outside++; if (ex.length < 5) ex.push('outside ' + hx(i)); }
  const srcOf = (h: number) => (qf ? qPatched : PATCHED);
  for (const h of DW) {
    const same = A[h] === B[h] && A[h + 1] === B[h + 1];
    const isMod = B[h] === srcOf(h)[h] && B[h + 1] === srcOf(h)[h + 1];
    if (fp[h] & 8 && !(fp[h] & 6)) { if (!same) shuffleIdentity++; continue; }
    if (fp[h]) {
      if (!same) {
        layerChanged++;
        if (fp[h] & 4) ipsOverwritten++;
        if (fp[h] & 2) qolOverwritten++;
        if (fp[h] & 1) fuseOverwritten++;
        if (ex.length < 12) ex.push(`layer-word-changed ${hx(h)} fp=${fp[h]}`);
      }
    } else if (!isMod) {
      notApplied++;
      if (ex.length < 12) ex.push(`mod-not-applied ${hx(h)}`);
    }
  }
  const marks = Buffer.from(A.subarray(...MARK)).equals(Buffer.from(B.subarray(...MARK)));
  // gameplay invariance of the mod for Fuse: Fuse(patched input) vs Fuse(clean input) outside the mod words / markers
  let fuseReadsMod = 0;
  for (let i = 0; i < f0.length; i++) if (!inDW[i] && (i < MARK[0] || i >= MARK[1]) && f0[i] !== f1[i]) fuseReadsMod++;
  const spoilerSame = JSON.stringify((await fuseRun(fuseIn0, s, s.patches)).spoiler) === JSON.stringify((await fuseRun(fuseIn1, s, s.patches)).spoiler);
  const palLine = pal.spoiler.split('\n').find((l) => l.startsWith('Palette:'));
  const ok = outside === 0 && layerChanged === 0 && notApplied === 0 && marks;
  console.log(
    `${ok ? 'OK  ' : 'FAIL'} ${c.name} [${Date.now() - t0} ms] outside=${outside} layerWordChanged=${layerChanged} (ips ${ipsOverwritten}, qol ${qolOverwritten}, fuse ${fuseOverwritten}) modNotApplied=${notApplied} shuffleIdentityTakenByMod=${shuffleIdentity} markersEqual=${marks} fuseOutputDependsOnModOutsideMod=${fuseReadsMod} fuseSpoilerSame=${spoilerSame}`,
  );
  console.log('     ', palLine);
  if (ex.length) console.log('      e.g.', ex.join('; '));
}

(async () => {
  fuse = caching(await createFuseEngine({ bundleText: fs.readFileSync('vendor/fuse/aosrando-opt-bundle.js', 'utf8') }));
  console.log('mod words', DW.length);
  const filt = process.argv[2] === 'allpresets' ? undefined : process.argv[2];
  for (const c of CFGS) if (!filt || c.name.includes(filt)) {
    try { await run(c); } catch (e) { console.log('ERROR', c.name, (e as Error).message); }
    fuseCache.clear();
  }
})();
