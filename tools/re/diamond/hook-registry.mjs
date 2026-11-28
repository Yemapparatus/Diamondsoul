#!/usr/bin/env node
// hook-registry.mjs - builds docs/re/diamond/taken-hooks.json: every vanilla ROM site that Fuse (any option)
// or the CopperSoul QoL patch (any option) writes, classified as code hook / code edit / function pointer /
// data table, plus third-party conventions (Xanthus, Reprise) and a conflict check of DiamondSoul's
// candidate hook sites.
//
// Inputs (all project docs, no ROM needed):
//   docs/re/fuse-rom-usage.json   (== docs/re/golden/fuse-rom-usage.real.json; real-ROM trace, 137 configs for Fuse
//                                  20260913, 136 for 20260531; the count written below is read from its meta)
//   docs/re/qol-writes.json       (QoL diff map, 30 option variants incl. EVERYTHING)
//   docs/re/diamond/rom-facts.json (boss rooms; optional, for the boss-room entity-list pointer candidates)
// Usage: node tools/re/diamond/hook-registry.mjs [--out docs/re/diamond/taken-hooks.json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diamondTakenSites } from './ds-taken.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, 'docs/re/diamond/taken-hooks.json');
const rd = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const P = (s) => parseInt(s, 16);

const CODE_START = 0x080000C0, CODE_END = 0x080E0334; // Fuse ReplaceLink GameConfig code range
const VANILLA_END = 0x08651164; // last vanilla data byte + 1 per ROM padding scan (Fuse: 0x086511E8)

// ------------------------------------------------------------------ Fuse
const fuse = rd('docs/re/fuse-rom-usage.json');
const fuseSites = [];
for (const r of fuse.patchedRanges) {
  const s = P(r.start), e = P(r.endExclusive);
  if (s >= 0x08651200) continue; // free-space writes: see free-space.json
  const inCode = s >= CODE_START && s < CODE_END;
  let cls;
  if (/hook|redirect/.test(r.kind) && inCode) cls = 'code-hook';
  else if (inCode && /code|byte|word/.test(r.kind)) cls = 'code-edit';
  else if (/pointer/.test(r.kind)) cls = 'function-pointer';
  else if (inCode) cls = 'code-region-data';
  else cls = 'data';
  fuseSites.push({ s, e, cls, feature: r.feature, option: r.optionKey, when: r.writtenWhen, kind: r.kind, presets: (r.presets || []).length, status: r.status });
}
// coalesce per (feature, cls) with gaps <= 0 (adjacent)
function coalesce(list, keyFn, gap = 0) {
  const groups = new Map();
  for (const x of list) { const k = keyFn(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  const out = [];
  for (const [, arr] of groups) {
    arr.sort((a, b) => a.s - b.s);
    let cur = null;
    for (const x of arr) {
      if (cur && x.s <= cur.e + gap) { cur.e = Math.max(cur.e, x.e); cur.n++; }
      else { if (cur) out.push(cur); cur = { ...x, n: 1 }; }
    }
    if (cur) out.push(cur);
  }
  return out.sort((a, b) => a.s - b.s);
}
const fuseCode = coalesce(fuseSites.filter((x) => x.cls !== 'data' && x.cls !== 'code-region-data'), (x) => `${x.feature}|${x.cls}`)
  .map((x) => ({ start: H(x.s), endExclusive: H(x.e), len: x.e - x.s, class: x.cls, feature: x.feature, option: x.option, writtenWhen: x.when, kind: x.kind, presetsUsing: x.presets, status: x.status }));
const fuseCodeRegionData = coalesce(fuseSites.filter((x) => x.cls === 'code-region-data'), (x) => x.feature, 0)
  .map((x) => ({ start: H(x.s), endExclusive: H(x.e), len: x.e - x.s, feature: x.feature, option: x.option, kind: x.kind }));
// data tables: summary per feature (range count + span); full list stays in fuse-rom-usage.json
const fuseData = [];
{
  const by = new Map();
  for (const x of fuseSites.filter((y) => y.cls === 'data')) {
    const k = x.feature; if (!by.has(k)) by.set(k, { feature: x.feature, option: x.option, kind: x.kind, ranges: 0, bytes: 0, min: x.s, max: x.e });
    const g = by.get(k); g.ranges++; g.bytes += x.e - x.s; g.min = Math.min(g.min, x.s); g.max = Math.max(g.max, x.e);
  }
  for (const g of by.values()) fuseData.push({ feature: g.feature, option: g.option, kind: g.kind, ranges: g.ranges, bytes: g.bytes, span: [H(g.min), H(g.max)] });
  fuseData.sort((a, b) => P(a.span[0]) - P(b.span[0]));
}
// stub return points / replaced vanilla ranges that are "taken" although Fuse does not write them
const fuseReserved = [
  { start: '0x080C7B54', endExclusive: '0x080C7B9C', why: 'NemesisFix (m19) code replace 080C7B54-080C7B9C: vanilla body replaced, always', source: 'fuse-patches.md 4.3/5' },
  { start: '0x08021278', endExclusive: '0x080212C8', why: 'TempHitboxFix (m21) code replace 08021278-080212C8, always', source: 'fuse-patches.md 5' },
  { start: '0x0806AF98', endExclusive: '0x0806B04B', why: 'FlameSpawnFix (m22) code replace 0806AF98-0806B04B, always (GroundEntity is now Fuse code)', source: 'fuse-patches.md 5' },
  { start: '0x080145EC', endExclusive: '0x080145EE', why: 'CharInitHook return point (Fuse code jumps back here)', source: 'fuse-patches.md App. A' },
  { start: '0x08000228', endExclusive: '0x0800022A', why: 'StartTeleport return point', source: 'fuse-patches.md App. A' },
  { start: '0x080685CC', endExclusive: '0x080685CE', why: 'DropOnceOnly return point', source: 'fuse-patches.md 8.1' },
  { start: '0x08021256', endExclusive: '0x08021258', why: 'BaloreKnockback return point (bigtoss)', source: 'fuse-logic.md 17' },
  { start: '0x08021808', endExclusive: '0x0802180A', why: 'BaloreKnockback return point (bigtoss)', source: 'fuse-logic.md 17' },
  { start: '0x080684F4', endExclusive: '0x080684F6', why: 'EnemyGuarenteeSoul return point', source: 'fuse-patches.md 4.4' },
  { start: '0x0806852C', endExclusive: '0x0806852E', why: 'EnemyGuarenteeSoul return point', source: 'fuse-patches.md 4.4' },
  { start: '0x080B20B8', endExclusive: '0x080B20BA', why: 'DiscArmorFreezeFix return point (slot found), always (Fuse 20260913)', source: 'fuse-patches.md 11' },
  { start: '0x080B20F8', endExclusive: '0x080B20FA', why: 'DiscArmorFreezeFix return point (no free room-entity slot), always (Fuse 20260913)', source: 'fuse-patches.md 11' },
  { start: '0x0804B834', endExclusive: '0x0804B836', why: 'ConsumableStatRando return point (consumstat=Random, Fuse 20260913)', source: 'fuse-patches.md 11' },
];

// ------------------------------------------------------------------ QoL
const qol = rd('docs/re/qol-writes.json');
const qolSites = [];
for (const [variant, v] of Object.entries(qol.variants)) for (const w of v.writes) {
  if (w.region !== 'fixed') continue;
  const s = P(w.gba), e = s + w.len;
  qolSites.push({ s, e, feature: w.feature, variant });
}
const qolMerged = coalesce(qolSites, (x) => x.feature).map((x) => {
  const variants = [...new Set(qolSites.filter((y) => y.feature === x.feature && y.s < x.e && y.e > x.s).map((y) => y.variant))];
  const inCode = x.s >= CODE_START && x.s < CODE_END;
  return { start: H(x.s), endExclusive: H(x.e), len: x.e - x.s, class: inCode ? 'code' : 'data', feature: x.feature, variants: variants.length > 6 ? `${variants.length} variants (${variants.slice(0, 3).join(', ')}, ...)` : variants };
});
const qolCode = qolMerged.filter((x) => x.class === 'code');
const qolData = [];
{
  const by = new Map();
  for (const x of qolMerged.filter((y) => y.class === 'data')) {
    if (!by.has(x.feature)) by.set(x.feature, { feature: x.feature, ranges: 0, bytes: 0, min: P(x.start), max: P(x.endExclusive) });
    const g = by.get(x.feature); g.ranges++; g.bytes += x.len; g.min = Math.min(g.min, P(x.start)); g.max = Math.max(g.max, P(x.endExclusive));
  }
  for (const g of by.values()) qolData.push({ feature: g.feature, ranges: g.ranges, bytes: g.bytes, span: [H(g.min), H(g.max)] });
}

// ------------------------------------------------------------------ third party conventions (not in our pipeline)
const external = [
  { start: '0x08043104', endExclusive: '0x08043108', who: 'Xanthus XanHooks (aos_r_xan_hook_update.asm; every Reprise-style "mode" patch)', what: 'HP-display update pointer -> 0x087D0001 dispatcher (calls 0x0804306D then 12 hook slots at 0x087D0040)', source: 'research/aos_patches-main/asm source/gameplay patches/aos_r_xan_hook_update.asm' },
  { start: '0x080A5284', endExclusive: '0x080A5288', who: 'Xanthus hyper mode', what: 'Chaos orb slot range 0x49..0xCF -> 0x1B..0x48', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x080D5690', endExclusive: '0x080D569A', who: 'Xanthus hyper mode', what: 'Graham fireball particle tweaks', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x080BCDAC', endExclusive: '0x080BCDB4', who: 'Xanthus hyper mode', what: 'Death scythe flame particle throttle', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x080B6842', endExclusive: '0x080B6846', who: 'Xanthus hyper mode', what: 'Balore little bats not spawned', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x080B5344', endExclusive: '0x080B5348', who: 'Xanthus hyper mode', what: 'Balore laser flame particles not spawned', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x0807AAA6', endExclusive: '0x0807AAAA', who: 'Xanthus hyper mode', what: 'Zombie spawner double-decrement fix', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x08070C4E', endExclusive: '0x08070C52', who: 'Xanthus hyper mode', what: 'Merman spawner fix', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x080937DE', endExclusive: '0x080937E2', who: 'Xanthus hyper mode', what: 'Medusa head spawner fix', source: 'aos_r_hyper_mode_*.asm' },
  { start: '0x08019522', endExclusive: '0x08019524', who: 'Xanthus attack shuffle', what: 'red soul MP requirement := constant', source: 'aos_r_attack_shuffle_mode.asm' },
  { start: '0x0850788C', endExclusive: '0x08507890', who: 'Reprise / CopperSoul QoL', what: 'start/copy/delete screen text pointer (QoL writes 0x08507888 len 4 in every run)', source: 'AoS ROM and RAM Notes.txt' },
];

// ------------------------------------------------------------------ DiamondSoul candidate sites
let facts = null; try { facts = rd('docs/re/diamond/rom-facts.json'); } catch { /* optional */ }
const candidates = [
  { id: 'perFrameHook', start: 0x08043104, len: 4, use: 'per-frame dispatcher (Xanthus method): HP-display entity update pointer -> DS dispatcher that calls 0x0804306D first', mods: 'windy, bouncy, swarm director, desperation snake watcher, Julius 500 HP, weapon-at-boss-kill, enemy speed' },
  { id: 'deathHardModeMask', start: 0x080BE92E, len: 2, use: 'Death state-1 spawn period mask: movs r0,#127 (normal) vs #63 (hard) at 0x080BE93C -> force hard/harder', mods: 'Hard mode Death (extra mini scythes)' },
  { id: 'boneDragonCall1', start: 0x080A4976, len: 4, use: 'BL BoneDragonCreate in Chaos2_Update_phase0 (first bone-snake spawn)', mods: 'Desperation Snake' },
  { id: 'boneDragonCall2', start: 0x080A49C8, len: 4, use: 'BL BoneDragonCreate in Chaos2_Update_phase0 (second call)', mods: 'Desperation Snake' },
  { id: 'createBossOrb', start: 0x080D6EF8, len: 8, use: 'entry of Create_BossOrb (boss-kill heal orb; called by every pre-Graham boss death)', mods: 'Different starting weapon at every boss kill' },
  { id: 'initPlayerNewGameSaveRoom', start: 0x080145C2, len: 10, use: 'Init_Player new-game: save sector/room := 0 (adds r0,#0x9E; strb; ldr; adds #0x9F; strb) -> boss test start', mods: 'DEBUG boss test start' },
  { id: 'initPlayerNewGamePositions', start: 0x080145CC, len: 0x18, use: 'Init_Player new-game camera/player start positions (0x080145CC..0x080145E3), before Fuse CharInitHook', mods: 'DEBUG boss test start' },
  { id: 'gameLoopHook', start: 0x0800021C, len: 12, use: 'game-loop per-frame site used by Fuse telestart and QoL save-heal: DO NOT USE', mods: '-' },
];
// enemy DNA create/update pointers of bosses
const BOSSES = { 0x21: 'Creaking Skull', 0x36: 'Manticore', 0x3C: 'Great Armor', 0x45: 'Big Golem', 0x6A: 'Headhunter', 0x6B: 'Death', 0x6C: 'Legion', 0x6D: 'Balore', 0x6E: 'Julius (Belmont)', 0x6F: 'Graham', 0x70: 'Chaos' };
for (const [id, name] of Object.entries(BOSSES)) {
  const rec = 0x080E9644 + Number(id) * 0x24;
  candidates.push({ id: `dna${Number(id).toString(16).toUpperCase()}`, start: rec, len: 8, use: `enemy DNA create/update pointers of ${name} (wrap for per-boss modifiers)`, mods: 'roguelike boss effects, swarms, double bosses' });
}
if (facts) for (const b of facts.rooms.bosses) {
  candidates.push({ id: `roomEntList_${b.sector}_${b.room}`, start: P(b.roomPtr) + 0x14, len: 4, use: `room ${b.sector}:${b.room} (${b.boss}) entity-list pointer (room+0x14): re-point to a copied list with added spawners`, mods: 'Add swarms to bosses, double bosses' });
}
const allTaken = [
  ...fuseSites.map((x) => ({ s: x.s, e: x.e, who: 'fuse', feature: x.feature, option: x.option, when: x.when })),
  ...fuseReserved.map((x) => ({ s: P(x.start), e: P(x.endExclusive), who: 'fuse-reserved', feature: x.why, option: '' })),
  ...qolSites.map((x) => ({ s: x.s, e: x.e, who: 'qol', feature: x.feature, option: x.variant })),
  ...external.map((x) => ({ s: P(x.start), e: P(x.endExclusive), who: 'external', feature: `${x.who}: ${x.what}`, option: '' })),
];
const candidateReport = candidates.map((c) => {
  const s = c.start, e = c.start + c.len;
  const hits = allTaken.filter((t) => t.s < e + 8 && t.e > s - 8);
  const uniq = new Map();
  for (const t of hits) {
    const overlap = t.s < e && t.e > s;
    const k = `${t.who}|${t.feature}|${overlap}`;
    if (!uniq.has(k)) uniq.set(k, { who: t.who, feature: t.feature, option: t.option, when: t.when, overlap, range: [H(t.s), H(t.e)], options: new Set() });
    uniq.get(k).options.add(t.option);
  }
  const conflicts = [...uniq.values()].map((u) => ({ ...u, options: [...u.options].slice(0, 6) }));
  const verdict = conflicts.some((x) => x.overlap && x.who !== 'external') ? 'TAKEN' : conflicts.some((x) => x.overlap) ? 'free in our pipeline (third-party patch uses it)' : conflicts.length ? 'free (neighbour within 8 bytes)' : 'free';
  return { id: c.id, start: H(s), endExclusive: H(e), use: c.use, mods: c.mods, verdict, conflicts };
});

const out = {
  meta: {
    subject: 'Vanilla ROM sites written by Fuse (all options) and the CopperSoul QoL (all options); DiamondSoul must not hook them',
    generatedBy: 'node tools/re/diamond/hook-registry.mjs',
    sources: [`docs/re/fuse-rom-usage.json (real-ROM runtime trace, ${fuse.meta.configsTraced} configurations, every option value and preset)`, 'docs/re/qol-writes.json (30 QoL variants incl. EVERYTHING)', 'docs/re/fuse-patches.md 4.3/5/8.2', 'research/aos_patches-main (Xanthus, third party)'],
    rules: [
      'A site is TAKEN if any Fuse option or any QoL option writes it: DiamondSoul is applied after both, so writing there would silently clobber them (or be clobbered).',
      'Keep 8 bytes of distance from a taken Thumb site (stubs are 8-10 bytes and literal pools follow them) and never hook a Fuse return point or a range Fuse replaced (fuseReserved).',
      'Function pointers in tables are hooks too (GraphicsAllocFixes rewrites 71 of them; Fuse MinotaurFakeOut rewrites enemy #21 create pointer).',
      'Data tables (enemy table, room entity lists, door records) are rewritten per seed by Fuse: patch them after Fuse, on top of the randomized values, never with constants captured from the vanilla ROM.',
      'Relink (Obj/Tar) patches move every vanilla address; DiamondSoul (like the QoL) is not compatible with a relinked ROM.',
    ],
    codeRegion: [H(CODE_START), H(CODE_END)],
  },
  fuse: { codeSites: fuseCode, codeRegionData: fuseCodeRegionData, reserved: fuseReserved, dataTables: fuseData },
  qol: { codeSites: qolCode, dataSites: qolData, ramState: ['0x020000B0 (u32, repurposed boss-rush timer: save-heal/Mina/Hammer bits)', '0x0200032D/0x0200032E (Doppelganger soul set B)', '0x02001096 (HP-display entity +0x5A palette byte, written every frame by save-heal-once)'] },
  external,
  candidates: candidateReport,
  // the sites DiamondSoul itself takes (from src/engines/diamond/layout.json; design section 5.5)
  diamondSoul: diamondTakenSites(ROOT),
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`fuse code sites ${fuseCode.length}, fuse data features ${fuseData.length}, qol code sites ${qolCode.length}, qol data features ${qolData.length}`);
for (const c of candidateReport) console.log(`${c.id.padEnd(28)} ${c.start} ${c.verdict}${c.conflicts.length ? '  <- ' + c.conflicts.map((x) => `${x.who}:${x.overlap ? 'OVERLAP' : 'near'}:${x.feature.slice(0, 60)}`).join(' | ') : ''}`);
console.log(`wrote ${path.relative(ROOT, OUT)}`);
