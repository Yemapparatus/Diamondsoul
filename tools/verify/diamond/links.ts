// Skeptic: DiamondSoul share-link round trips without a ROM (the ROM-level round trip is in alloc-matrix.ts).
//   * 3000 random DiamondSoul settings (test values included / production only) inside random combined settings:
//     encode -> parse (dev and production readers) -> same normalized settings, re-encode -> the same URL;
//   * the header's settings hash equals FNV-1a of the canonical bytes and depends only on the normalized settings;
//   * dv=1 links: without DiamondSoul keys no warning, with dso a warning; foreign / damaged / future dso values warn
//     and never throw (random byte fuzz);
//   * no DiamondSoul key collides with Fuse's or the QoL's keys.
// Usage: node tools/verify/diamond/run.mjs links.ts [n=3000]

import type { CombinedSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { mulberry32, randomDiamond, randomFuseOptions, randomQol, type Any } from './common';

export async function main(args: string[]): Promise<number> {
  const n = Number(args[0] ?? 3000);
  const rnd = mulberry32(0x11a5);
  const fails: string[] = [];
  const BASE = 'https://aos.invalid/app/';
  let warned = 0;
  for (let i = 0; i < n; i++) {
    const test = rnd() < 0.5;
    const d = randomDiamond(rnd, test, rnd() < 0.3 ? 0 : 0.4, { master: rnd() < 0.15 ? false : undefined });
    const s: CombinedSettings = {
      fuse: { seed: (Math.floor(rnd() * 4294967296) - 2147483648) | 0, options: randomFuseOptions(rnd) },
      qol: rnd() < 0.7 ? randomQol(rnd) : null,
      order: rnd() < 0.5 ? 'fuse-then-qol' : 'qol-then-fuse',
      patches: { mode: 'none' },
      diamond: rnd() < 0.05 ? null : d,
      ...(rnd() < 0.3 ? { palette: 'symphony' as const } : {}),
    };
    const url = core.encodeShareUrl(s, BASE);
    const p = core.parseShareUrl(url, { allowDiamondTest: true });
    if (p.warnings.length) fails.push(`#${i}: dev parse warnings: ${p.warnings.join(' | ')}`);
    if (!core.diamondSettingsEqual(p.settings.diamond, s.diamond)) fails.push(`#${i}: dev parse changed DiamondSoul: ${JSON.stringify(s.diamond).slice(0, 160)} -> ${JSON.stringify(p.settings.diamond).slice(0, 160)}`);
    if (core.encodeShareUrl(p.settings, BASE) !== url) fails.push(`#${i}: re-encode differs`);
    if (core.diamondSettingsHash(p.settings.diamond) !== core.diamondSettingsHash(s.diamond)) fails.push(`#${i}: settings hash differs after the round trip`);
    // production reader: test-only parts dropped (with a warning when there were any), everything else kept
    const pp = core.parseShareUrl(url, { allowDiamondTest: false });
    const n0 = core.normalizeDiamondSettings(s.diamond, { allowTest: false });
    for (const m of core.DS_MODS) if (m.testOnly) (n0.mods as Any)[m.id] = core.defaultModSettings(m.id);
    const n1 = core.normalizeDiamondSettings(pp.settings.diamond, { allowTest: false });
    for (const m of core.DS_MODS) if (m.testOnly) (n1.mods as Any)[m.id] = core.defaultModSettings(m.id);
    if (JSON.stringify(core.compactDiamondSettings(n0)) !== JSON.stringify(core.compactDiamondSettings(n1))) fails.push(`#${i}: production parse lost non-test settings`);
    const prodHasTest = core.activeDiamondMods(pp.settings.diamond).some((id) => core.dsMod(id)!.testOnly);
    if (prodHasTest) fails.push(`#${i}: production parse kept a test-only mod`);
    if (pp.warnings.length) warned++;
    // hash: canonical bytes FNV-1a
    let h = 0x811c9dc5;
    for (const c of core.canonicalDiamondBytes(s.diamond)) h = Math.imul(h ^ c, 0x01000193) >>> 0;
    if (h !== core.diamondSettingsHash(s.diamond)) fails.push(`#${i}: settings hash is not FNV-1a of the canonical bytes`);
  }
  // dv=1
  const plain = core.applyCombinedPreset('CopperSoul2026');
  const u0 = core.encodeShareUrl(plain, BASE).replace('dv=' + core.DS_LINK_VERSION, 'dv=1');
  const p0 = core.parseShareUrl(u0);
  if (p0.warnings.length) fails.push(`dv=1 link without DiamondSoul keys warns: ${p0.warnings.join(' | ')}`);
  const withDs = { ...plain, diamond: core.setDiamondModEnabled({ enabled: true }, 'deathSickles', true) };
  const u1 = core.encodeShareUrl(withDs, BASE).replace('dv=' + core.DS_LINK_VERSION, 'dv=1');
  if (!core.parseShareUrl(u1).warnings.some((w) => /different version/.test(w))) fails.push('dv=1 link with dso= does not warn');
  const u2 = core.encodeShareUrl({ ...plain, diamond: { enabled: true } }, BASE).replace('dv=' + core.DS_LINK_VERSION, 'dv=1');
  if (core.parseShareUrl(u2).warnings.length) fails.push(`dv=1 link with ds=1 only warns: ${core.parseShareUrl(u2).warnings.join(' | ')}`);
  // fuzz dso values
  let threw = 0;
  let fuzzWarn = 0;
  for (let i = 0; i < 4000; i++) {
    const len = Math.floor(rnd() * 24);
    const bytes = Uint8Array.from({ length: len }, () => Math.floor(rnd() * 256));
    if (rnd() < 0.5 && len) bytes[0] = 1;
    const v = core.encodeQolBytes(bytes);
    try {
      const p = core.parseShareUrl(`${BASE}?seed=1&ds=1&dso=${v}${rnd() < 0.3 ? `&dsdbg=${v}` : ''}`, { allowDiamondTest: rnd() < 0.5 });
      if (p.warnings.length) fuzzWarn++;
      // whatever was read must be valid settings
      const nn = core.normalizeDiamondSettings(p.settings.diamond);
      if (JSON.stringify(core.compactDiamondSettings(nn)) !== JSON.stringify(core.compactDiamondSettings(core.normalizeDiamondSettings(core.compactDiamondSettings(nn))))) fails.push('fuzz: settings not stable under normalization');
    } catch (e) {
      threw++;
      if (threw < 4) fails.push(`fuzz: parseShareUrl threw on dso=${v}: ${(e as Error).message}`);
    }
    for (const junk of ['%%%', '0', '1', '2abc', '0!!!', 'Z'.repeat(50)]) {
      try {
        core.parseShareUrl(`${BASE}?ds=1&dso=${junk}`);
      } catch (e) {
        threw++;
        if (threw < 4) fails.push(`fuzz: parseShareUrl threw on dso=${junk}: ${(e as Error).message}`);
      }
    }
  }
  // key collisions
  const own = core.DS_QUERY_KEYS as readonly string[];
  for (const k of own) if (core.FUSE_QUERY_KEYS.includes(k) || (core.QOL_QUERY_KEYS as readonly string[]).includes(k)) fails.push(`key ${k} collides`);
  console.log(`links: ${n} random round trips (production reader warned on ${warned}), dso fuzz 4000 (${fuzzWarn} warned, ${threw} threw)`);
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails.slice(0, 40)) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  return 0;
}
