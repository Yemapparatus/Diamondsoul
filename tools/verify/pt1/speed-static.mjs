#!/usr/bin/env node
// tools/verify/pt1/speed-static.mjs - static check of the regular-enemy speed rolls over many seeds, on output ROMs
// built in memory through the project's code (nothing is written but the JSON report into the scratch dir):
//   * the class table (spd_config + 0x18 + id): only 115/120/125 % (k 3/4/5) and 75..50 % (0x85..0x8A) for regular types;
//     0 for every boss type (Graham may carry the Kaizo final-form class 5 when Kaizo Graham is on);
//   * every enemy name: a tagged type ends in "+Sp" (class plus) / "-Sp" (class minus), an untagged one does not; no
//     arrow glyph (147 / 148) anywhere; width <= 104 px in the game font; boss names never tagged;
//   * the share of plus / minus types per profile.
//   node tools/verify/pt1/speed-static.mjs --out <dir> [--seeds 200] [--ruleset 12]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';
import { scratchDir, writeJson } from './pt1-lib.mjs';

const REPO = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
const args = parseArgs(process.argv.slice(2));
const out = scratchDir(args.out);
const SEEDS = Number(args.seeds ?? 200);
const RS = Number(args.ruleset ?? 12);
const BOSSES = [0x21, 0x36, 0x3c, 0x45, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70];
const CLASS0 = 0x087b4018;
const PLUS = new Set([3, 4, 5]);
const MINUS = new Set([0x85, 0x86, 0x87, 0x88, 0x89, 0x8a]);
const rd32 = (r, a) => (r[a - 0x08000000] | (r[a - 0x08000000 + 1] << 8) | (r[a - 0x08000000 + 2] << 16) | (r[a - 0x08000000 + 3] << 24)) >>> 0;
const nameOf = (r, id) => {
  const p = rd32(r, 0x085074ac + 4 * id);
  const o = p - 0x08000000;
  if (o < 0 || o >= r.length || r[o] !== 1 || r[o + 1] !== 0) return null;
  const t = [];
  for (let k = 2; k < 80; k++) {
    if (r[o + k] === 6 && r[o + k + 1] === 0x0a) return t;
    t.push(r[o + k]);
  }
  return null;
};
const width = (r, t) => t.reduce((a, c) => a + (c >= 32 ? r[0x080e2ec1 + 4 * (c - 32) - 0x08000000] : 0), 0);
const show = (t) => t.map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c}>`)).join('');

function check(r, clean, label, { kaizo = false } = {}) {
  const issues = [];
  const counts = { plus: 0, minus: 0, tagged: 0, shortened: 0, widest: 0 };
  for (let id = 0; id < 113; id++) {
    const c = r[CLASS0 - 0x08000000 + id];
    const nm = nameOf(r, id);
    const s = nm ? show(nm) : null;
    if (nm && nm.some((x) => x === 147 || x === 148)) issues.push(`${label}: arrow glyph in name of 0x${id.toString(16)} "${s}"`);
    if (BOSSES.includes(id)) {
      if (c !== 0 && !(kaizo && id === 0x6f && c === 5)) issues.push(`${label}: boss 0x${id.toString(16)} has class 0x${c.toString(16)}`);
      if (s && /[+-]Sp$/.test(s)) issues.push(`${label}: boss 0x${id.toString(16)} name tagged "${s}"`);
      continue;
    }
    if (c === 0) {
      if (s && /[+-]Sp$/.test(s)) issues.push(`${label}: untagged type 0x${id.toString(16)} has a tag "${s}"`);
      continue;
    }
    if (PLUS.has(c)) counts.plus++;
    else if (MINUS.has(c)) counts.minus++;
    else issues.push(`${label}: type 0x${id.toString(16)} class 0x${c.toString(16)} outside the tiers`);
    if (!s) continue;
    const want = c & 0x80 ? '-Sp' : '+Sp';
    if (!s.endsWith(want)) issues.push(`${label}: type 0x${id.toString(16)} class 0x${c.toString(16)} name "${s}" lacks ${want}`);
    else counts.tagged++;
    const w = width(r, nm);
    counts.widest = Math.max(counts.widest, w);
    if (w > 104) issues.push(`${label}: name "${s}" is ${w} px`);
    const before = nameOf(clean, id);
    if (before && s.length < show(before).length + 3 && !s.includes(',')) counts.shortened++;
  }
  return { issues, counts };
}

const server = await createServer({ root: REPO, configFile: path.join(REPO, 'vite.config.ts'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
const load = (m) => server.ssrLoadModule(m);
const rep = { seeds: SEEDS, profiles: {}, ruleset: [], issues: [] };
try {
  const core = await load('/src/core/index.ts');
  const diamond = await load('/src/engines/diamond/index.ts');
  const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
  for (const profile of ['mild', 'wild', 'allplus', 'allminus', 'plus', 'minus']) {
    const tierHist = {};
    const share = { plus: [], minus: [] };
    const n = profile.startsWith('all') || profile === 'plus' || profile === 'minus' ? 5 : SEEDS;
    for (let seed = 1; seed <= n; seed++) {
      let d = core.setDiamondModEnabled({ enabled: true }, 'enemySpeed', true);
      d = core.setDiamondParam(d, 'enemySpeed', 'profile', profile);
      const res = diamond.applyDiamond(rom, d, { seed: seed * 7919, cleanRom: rom });
      const r = res.rom;
      const c = check(r, rom, `${profile}#${seed}`);
      rep.issues.push(...c.issues);
      share.plus.push(c.counts.plus);
      share.minus.push(c.counts.minus);
      for (let id = 0; id < 113; id++) {
        const k = r[CLASS0 - 0x08000000 + id];
        if (k) tierHist[k.toString(16)] = (tierHist[k.toString(16)] ?? 0) + 1;
      }
    }
    rep.profiles[profile] = { builds: n, tierHist, plusMean: +(share.plus.reduce((a, b) => a + b, 0) / n).toFixed(2), minusMean: +(share.minus.reduce((a, b) => a + b, 0) / n).toFixed(2) };
    console.log(profile, JSON.stringify(rep.profiles[profile]));
  }
  // the ruleset (combined preset DiamondSoul: Fuse IronSoul + QoL IronSoul + the ruleset), production builds
  const fuseEng = await load('/src/engines/fuse/index.ts');
  const qolEng = await load('/src/engines/qol/index.ts');
  const adapter = await load('/src/engines/diamond/relinkAdapter/index.ts');
  const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
  const added = adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
  if (!added.ok) throw new Error(added.error);
  const fuse = await fuseEng.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
  const qol = qolEng.createQolEngine();
  const identity = core.identifyRom(rom);
  for (let i = 0; i < RS; i++) {
    const seed = 100003 + i * 7777;
    const s = core.applyCombinedPreset('DiamondSoul');
    s.fuse.seed = seed;
    const g = await core.generateCombined(rom, s, { fuse, qol }, { identity, presetId: 'DiamondSoul' });
    const c = check(g.rom, rom, `ruleset#${seed}`, { kaizo: true });
    rep.issues.push(...c.issues);
    const sp = g.spoiler.split('\n').filter((l) => /Enemy speed|\+Sp|-Sp|shortened/.test(l)).map((l) => l.slice(0, 400));
    const tagged = [];
    for (let id = 0; id < 113; id++) {
      const k = g.rom[CLASS0 - 0x08000000 + id];
      if (k && !BOSSES.includes(id)) tagged.push(show(nameOf(g.rom, id) ?? []));
    }
    rep.ruleset.push({ seed, counts: c.counts, graham: g.rom[CLASS0 - 0x08000000 + 0x6f], hdrBits: '0x' + Buffer.from(g.rom.subarray(0x7b0008, 0x7b000c)).readUInt32LE(0).toString(16), tagged, spoiler: sp, filename: g.filename });
    console.log('ruleset', seed, JSON.stringify(c.counts), 'graham', g.rom[CLASS0 - 0x08000000 + 0x6f], c.issues.length);
  }
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  await server.close();
  writeJson(path.join(out, 'speed-static.json'), rep);
  console.log('issues', rep.issues.length, JSON.stringify(rep.issues.slice(0, 20)));
  if (rep.error) console.log('ERROR', rep.error);
}
