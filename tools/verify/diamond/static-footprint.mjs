#!/usr/bin/env node
// Skeptic (static, no ROM): the DiamondSoul allocation map typed from docs/DIAMONDSOUL-DESIGN.md section 5 (NOT from
// layout.json) against every traced write of the originals:
//   * docs/re/fuse-rom-usage.json patchedRanges (136 Fuse configurations) and freeSpaceRegions (incl. the RomAllocator);
//   * docs/re/qol-writes.json (30 QoL variants; addresses of allocated blocks), plus the QoL data allocator's start;
//   * the RAM map of section 2.5 against every {u32(dsram+N)} hole of every template, by module.
// Owned overwrites (EN name pointers, the marker table, the QoL mirror literal) are expected to meet their owner and
// are only reported. Also cross-checks layout.json against the design map (same slots, sites, trampolines).
// Usage: node tools/verify/diamond/static-footprint.mjs

import fs from 'node:fs';
import path from 'node:path';

const P = (s) => (typeof s === 'number' ? s : parseInt(s, 16));
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const R = (name, a, len, kind = 'ds') => ({ name, start: a, end: a + len, kind });
const DESIGN = [
  R('header', 0x087b0000, 0x100), R('core', 0x087b0100, 0xf00), R('roomEffects', 0x087b1000, 0x1000), R('chaosDvd', 0x087b2000, 0x800),
  R('chaosDesperation', 0x087b2800, 0x800), R('swarms', 0x087b3000, 0x1000), R('enemySpeed', 0x087b4000, 0x1000), R('weaponPerKill', 0x087b5000, 0x1000),
  R('doubleHeadhunter', 0x087b6000, 0x800), R('doubleBalore', 0x087b6800, 0x800), R('juliusTwin', 0x087b7000, 0x1000), R('gym', 0x087b8000, 0x1000),
  R('speedStrings', 0x087b9100, 0x2f00), R('credits', 0x087bc000, 0x400), R('reserve', 0x087bc400, 0xc00), // credits moved (DS-BYTES-1)
  R('doubleBaloreTogether', 0x087bd000, 0x1800), R('reserve', 0x087be800, 0x9800), // design 5.1 (2026-10-19)
  R('kaizoGraham', 0x087c8000, 0x4000), R('reserve', 0x087cc000, 0x4000), // fusecv's objects (relink adapter), design 5.1
  R('kaizoG1Fsm', 0x080d42a8, 8), R('kaizoG2Wave', 0x080d4860, 8), R('kaizoG1Orb', 0x080d50e0, 8), R('kaizoG2Spawn', 0x080d52a8, 8), R('kaizoG2Orb', 0x080d5454, 8),
  R('frameHook', 0x08043104, 4), R('inputStamp', 0x080009a0, 8), R('deathNormal', 0x080be92e, 2), R('deathHard', 0x080be93c, 2),
  R('speedCall', 0x08000b96, 4), R('orbCall', 0x080d6efa, 4), R('soulCall', 0x080d730a, 4), R('snakeHeapCall', 0x080a57f4, 4),
  R('trOrb', 0x081075a0, 8), R('trSoul', 0x081075a8, 8), R('trSnake', 0x081075b0, 8), R('trSpeed', 0x081075b8, 8),
  R('glyphs', 0x08509cf4, 0x14), R('glyphWidths', 0x080e308d, 5),
  R('dbtPalBody', 0x080b4600, 4), R('dbtPalHand', 0x080b4d22, 4), R('dbtPalBeam', 0x080b511a, 4), R('dbtPalFlame', 0x080b524c, 4), R('dbtPalSweep', 0x080b5482, 4),
  R('dbtFadeHandIn', 0x080b4764, 4), R('dbtFadeHandOut', 0x080b4ec8, 4), R('dbtFadeEntry', 0x080b575a, 4), R('dbtFadeDeath', 0x080b5bb0, 4),
  R('trBalorePal', 0x08107580, 8), R('trBaloreFade', 0x08107588, 16),
  // ... and its phase-2 capacity rules (2026-10-19, double-balore.md 12)
  R('dbtSlotFlareA', 0x080b587c, 4), R('dbtSlotFlareB', 0x080b589e, 4), R('dbtSlotBeam', 0x080b58fe, 4), R('dbtSlotFlame', 0x080b552c, 4),
  R('dbtEmberBurn', 0x080b5344, 4), R('dbtEmberDie', 0x080b53a6, 4), R('dbtHumStop', 0x080b55ea, 4),
  R('trBaloreSlot', 0x08107598, 8), R('trBaloreEmber', 0x08107568, 16), R('trBaloreHum', 0x08107578, 8),
  R('dbtObj', 0x08000250, 4), R('trBaloreObj', 0x08107560, 8),
  R('enNamePtrs', 0x085074ac, 452, 'owned'), R('markers', 0x08701400, 48, 'owned'), R('qolPool', 0x08113df0, 3600, 'owned'),
];
const RAM = {
  core: [[0x0203f000, 0x0203f080], [0x0203f2a0, 0x0203f2d0], [0x0203f7f0, 0x0203f800]],
  gym: [[0x0203f080, 0x0203f100]],
  roomEffects: [[0x0203f100, 0x0203f200]],
  chaosDvd: [[0x0203f200, 0x0203f240]],
  chaosDesperation: [[0x0203f200, 0x0203f240], [0x0203f400, 0x0203f6d4]],
  swarms: [[0x0203f240, 0x0203f260]],
  doubleHeadhunter: [[0x0203f260, 0x0203f280]],
  doubleBalore: [[0x0203f270, 0x0203f280]],
  doubleBaloreTogether: [[0x0203f380, 0x0203f3e0]],
  juliusTwin: [[0x0203f280, 0x0203f2a0], [0x0203f2d0, 0x0203f2e0]],
  enemySpeed: [[0x0203f300, 0x0203f33c]],
  weaponPerKill: [[0x0203f340, 0x0203f368]],
};
// every module may read the core state / boss context and use its own spawn record (core's block)
const SHARED_READ = [[0x0203f000, 0x0203f080], [0x0203f2a0, 0x0203f2d0]];
const GYM_FIELDS = { chaosDvd: [0x0203f0a0], weaponPerKill: [0x0203f0a4] }; // mailbox fields read by test builds (documented)

const fails = [];
const notes = [];
const overlap = (a, b) => a.start < b.end && b.start < a.end;

// 1. design regions do not overlap one another
for (let i = 0; i < DESIGN.length; i++) for (let j = i + 1; j < DESIGN.length; j++) if (overlap(DESIGN[i], DESIGN[j])) fails.push(`design regions overlap: ${DESIGN[i].name} / ${DESIGN[j].name}`);

// 2. Fuse
const fu = JSON.parse(fs.readFileSync('docs/re/fuse-rom-usage.json', 'utf8'));
let nf = 0;
const ownedHits = new Map();
for (const r of fu.patchedRanges) {
  const w = { start: P(r.start), end: P(r.endExclusive) };
  nf++;
  for (const d of DESIGN) {
    if (!overlap(d, w)) continue;
    if (d.kind === 'owned') ownedHits.set(`${d.name} <- Fuse ${r.feature}`.slice(0, 120), true);
    else fails.push(`${d.name} ${H(d.start)}-${H(d.end - 1)} overlaps Fuse write ${r.start}-${r.end} (${r.feature}; ${r.optionKey ?? ''}=${(r.optionValues ?? []).join('|')})`);
  }
}
for (const r of fu.freeSpaceRegions) {
  const w = { start: P(r.start), end: P(r.endExclusive ?? P(r.end) + 1) };
  for (const d of DESIGN) {
    if (!overlap(d, w)) continue;
    if (d.kind === 'owned') ownedHits.set(`${d.name} <- Fuse region ${r.usedBy}`.slice(0, 120), true);
    else fails.push(`${d.name} lies in Fuse's free-space region ${r.start}-${r.end} (${r.usedBy})`);
  }
}
// 3. QoL
const qw = JSON.parse(fs.readFileSync('docs/re/qol-writes.json', 'utf8'));
let nq = 0;
const variants = Object.values(qw.variants);
for (const v of [{ options: 'default', writes: Object.values(qw.default) }, ...variants]) {
  for (const x of v.writes ?? []) {
    const a = P(x.gba);
    const w = { start: a, end: a + (x.len ?? 1) };
    nq++;
    for (const d of DESIGN) {
      if (!overlap(d, w)) continue;
      if (d.kind === 'owned') ownedHits.set(`${d.name} <- QoL ${x.feature}`.slice(0, 120), true);
      else fails.push(`${d.name} overlaps QoL write ${x.gba}+${x.len} (${x.feature}, options ${JSON.stringify(v.options).slice(0, 80)})`);
    }
  }
  for (const x of v.directStores ?? []) {
    const a = P(x.gba ?? x.file);
    const w = { start: a | 0x08000000, end: (a | 0x08000000) + (x.len ?? 1) };
    for (const d of DESIGN) if (d.kind !== 'owned' && overlap(d, w)) fails.push(`${d.name} overlaps a QoL direct store ${H(w.start)}`);
  }
}

// 4. layout.json agrees with the design map
const lay = JSON.parse(fs.readFileSync('src/engines/diamond/layout.json', 'utf8'));
const layRanges = [];
for (const [id, m] of Object.entries(lay.modules)) for (const [s, l] of m.rom ?? []) layRanges.push({ name: id, start: P(s), end: P(s) + P(l) });
for (const [id, s] of Object.entries(lay.sites)) layRanges.push({ name: id, start: P(s.start), end: P(s.start) + s.len });
for (const [id, t] of Object.entries(lay.trampolines)) layRanges.push({ name: `tramp:${id}`, start: P(t.start), end: P(t.start) + t.len });
for (const [id, o] of Object.entries(lay.owned)) layRanges.push({ name: `owned:${id}`, start: P(o.start), end: P(o.start) + o.len });
for (const l of layRanges) {
  const inside = DESIGN.find((d) => l.start >= d.start && l.end <= d.end && d.name !== 'reserve');
  if (!inside) fails.push(`layout.json ${l.name} ${H(l.start)}-${H(l.end - 1)} is not inside one design region`);
}
for (const d of DESIGN) if (d.name !== 'reserve' && !layRanges.some((l) => l.start === d.start && l.end === d.end)) notes.push(`design region ${d.name} ${H(d.start)}+${d.end - d.start} has no exact layout.json twin`);

// 5. RAM holes of every template
const tdir = 'src/engines/diamond/templates';
const files = fs.readdirSync(tdir).filter((f) => f.endsWith('.json')).map((f) => path.join(tdir, f));
files.push('vendor/diamond/roomEffects.json');
let holes = 0;
for (const f of files) {
  const t = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (t.stub || t.placeholder) continue;
  const mod = t.module;
  const own = RAM[mod] ?? [];
  for (const [key, e] of Object.entries(t.templates)) {
    for (const m of e.hex.matchAll(/\{u32\(dsram\+0x([0-9a-fA-F]+)\)\}/g)) {
      holes++;
      const a = 0x0203f000 + parseInt(m[1], 16);
      const ok = mod === 'core' ? own.some(([s, x]) => a >= s && a < x) : own.some(([s, x]) => a >= s && a < x) || SHARED_READ.some(([s, x]) => a >= s && a < x) || (GYM_FIELDS[mod] ?? []).includes(a);
      if (!ok) fails.push(`${mod}/${key}: RAM ${H(a)} outside its design RAM block`);
      if (a >= 0x0203f800) fails.push(`${mod}/${key}: RAM ${H(a)} outside the DiamondSoul RAM block`);
    }
    // absolute EWRAM words that are not holes but point into the DS RAM block (would not move with the RAM base)
    const bytes = e.hex.replace(/\{[^}]*\}/g, (h) => '00'.repeat(h.startsWith('{bl') ? 4 : 4));
    for (let i = 0; i + 8 <= bytes.length; i += 2) {
      const w = parseInt(bytes.slice(i + 6, i + 8) + bytes.slice(i + 4, i + 6) + bytes.slice(i + 2, i + 4) + bytes.slice(i, i + 2), 16) >>> 0;
      if (w >= 0x0203f000 && w < 0x0203f800 && (i / 2) % 4 === 0) notes.push(`${mod}/${key}: literal ${H(w)} at +${i / 2} is not a relocation hole`);
    }
  }
}

console.log(`static-footprint: ${DESIGN.length} design regions vs ${nf} Fuse ranges + ${fu.freeSpaceRegions.length} Fuse free-space regions + ${nq} QoL writes (${variants.length + 1} variants); ${layRanges.length} layout.json ranges; ${holes} RAM holes`);
for (const k of ownedHits.keys()) console.log('owned overwrite meets its owner (expected): ' + k);
for (const n of notes) console.log('note: ' + n);
if (fails.length) {
  console.log(`FAIL (${fails.length}):`);
  for (const f of fails.slice(0, 50)) console.log('  ' + f);
  process.exit(1);
}
console.log('OK');
