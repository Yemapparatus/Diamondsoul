#!/usr/bin/env node
'use strict';
/*
 * qol-diffmap.js - per-option byte diff map of the CopperSoul QoL patcher, using the reference oracle
 * tools/re/qol-headless.js (original bundle code).
 *
 * For every option toggled alone (plus the two presets and an "everything on" run) it reports
 *   - the changed byte ranges vs the default-options output (diff; ranges separated by <= GAP unchanged
 *     bytes are merged, GAP defaults to 3, so a coincidentally-equal byte does not split a block),
 *   - the exact ranges written by the patcher (trace of every $M.write() call and every direct array store,
 *     including bytes rewritten with their old value), classified as
 *       fixed   = absolute hook/data site in the vanilla ROM image,
 *       code@   = allocated in the "germanBestiaryFlavorText" free region (starts 0x08113DF0),
 *       data@   = allocated in the "dacoEndROM" free region (starts 0x087AC000),
 *   - content dependence: the same run on a second synthetic fill (B); any written byte that differs
 *     between fill A and fill B is reported as ROM-content-dependent.
 * All inputs are SYNTHETIC: 8 MiB xorshift32 fill, with the [DEBUG-SYNTH] name tables of
 * qol-headless.debugSynthNameTables() planted (required by the ban-rename routine, see qol-engine.md).
 *
 * usage: node tools/re/qol-diffmap.js [--md out.md] [--json out.json] [--writes out.json] [--gap N]
 *                                     [--fuse docs/re/fuse-rom-usage.json]
 *                                     [--listing out.txt]      Thumb disassembly of every write per option
 *                                     [--features-md out.md]   per-option table of fixed-site writes
 *                                     [--bytes]                keep the written bytes in --writes / --listing
 *
 * --writes and --listing leave out the bytes the patcher writes (they are the QoL bundle's code and data, third-party
 * material): addresses, lengths, allocations, the disassembly text without its byte column, and decoded texts remain.
 * With --bytes they include the hex as well; write such output only under the git-ignored tools/re/out-<name>/
 * (a "never publish" path in vendor/PERMISSIONS.json), never into docs/.
 */

const fs = require('fs');
const path = require('path');
const q = require('./qol-headless.js');
let thumb = null;
try { thumb = require('./thumb-disasm.js'); } catch (e) { /* listing falls back to hex */ }
const NL = String.fromCharCode(10);
const BS = String.fromCharCode(92);
const S2_KEYS = new Set(Object.keys(q.getInternals().s2).map((k) => +k - 0x08000000));

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const GAP = +opt('--gap', 3);
const BYTES = args.includes('--bytes');
const ROOT = path.resolve(__dirname, '..', '..');
const FUSE = opt('--fuse', path.join(ROOT, 'docs', 're', 'fuse-rom-usage.json'));

const CODE_BASE = 0x113DF0; // JM.germanBestiaryFlavorText - 0x08000000
const DATA_BASE = 0x7AC000; // JM.dacoEndROM - 0x08000000
const hx = (n, w = 0) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const gba = (off) => hx(0x08000000 + off, 8);

const FLAGS = Object.keys(q.FLAG_ACTIONS);
const VARIANTS = [
  ['muteBGM', { muteBGM: true }],
  ['character=SHANOA (UI select: also sets stats 280/50/10/0/11/9)', { character: 'SHANOA' }],
  ['startingStats.hp=999', { startingStats: { hp: 999 } }],
  ...FLAGS.map((k) => [k, { [k]: true }]),
  ['minaHeal=1 (one time heal)', { minaHeal: 1 }],
  ['minaHeal=2 (disabled)', { minaHeal: 2 }],
  ['hammerShop=1 (max 1 item)', { hammerShop: 1 }],
  ['hammerShop=2 (disabled)', { hammerShop: 2 }],
  ['equipmentBans weapon Knife, auto-equip OFF', { equipmentBans: { weapons: ['Knife'] } }],
  ['enableAutoEquipItems + weapon ban Knife', { enableAutoEquipItems: true, equipmentBans: { weapons: ['Knife'] } }],
  ['enableAutoEquipItems + armor ban Casual Clothes', { enableAutoEquipItems: true, equipmentBans: { armor: ['Casual Clothes'] } }],
  ['soulBans red Bat', { soulBans: { red: ['Bat'] } }],
  ['soulBans blue Flying Armor', { soulBans: { blue: ['Flying Armor'] } }],
  ['soulBans yellow Undine', { soulBans: { yellow: ['Undine'] } }],
  ['preset CopperSoul', { preset: 'CopperSoul' }],
  ['preset IronSoul', { preset: 'IronSoul' }],
  ['EVERYTHING (all flags, Shanoa, stats, mute, mina 2, hammer 2, bans)', {
    ...Object.fromEntries(FLAGS.map((k) => [k, true])), muteBGM: true, character: 'SHANOA',
    startingStats: { hp: 999, mp: 99, strength: 20, constitution: 20, intelligence: 20, luck: 20 }, minaHeal: 2, hammerShop: 2,
    equipmentBans: { weapons: ['Claimh Solais', 'Final Sword', 'Valmanway'], armor: ['Chaos Ring'] },
    soulBans: { red: ['Dryad', 'Kyoma Demon'], blue: ['Persephone', 'Alura Une'], yellow: ['Succubus', 'Giant Worm'] },
  }],
];

function region(off) {
  if (off >= DATA_BASE && off < DATA_BASE + 0x4000) return 'data'; // observed max use: 0x087AD9EB
  if (off >= CODE_BASE && off < CODE_BASE + 0x1210) return 'code'; // observed max use: 0x08114B1E (all options)
  return 'fixed';
}
/** render a list of ranges, collapsing runs of >= 4 equal-length, equally-spaced ranges */
function compact(ranges) {
  const out = [];
  for (let i = 0; i < ranges.length;) {
    const len = ranges[i][1] - ranges[i][0];
    let j = i + 1;
    const step = j < ranges.length ? ranges[j][0] - ranges[i][0] : 0;
    while (j < ranges.length && ranges[j][1] - ranges[j][0] === len && ranges[j][0] - ranges[j - 1][0] === step) j++;
    if (j - i >= 4) { out.push(`${rangeLabel(ranges[i])} x${j - i} (step ${hx(step)})`); i = j; }
    else { out.push(rangeLabel(ranges[i])); i++; }
  }
  return out.join(' ');
}
function rangeLabel([a, b]) {
  const r = region(a);
  const len = b - a;
  if (r === 'fixed') return `${gba(a)}+${len}`;
  return `${r}@${gba(a)}+${len}`;
}
function decodeBL(u8, off) {
  const h1 = u8[off] | (u8[off + 1] << 8), h2 = u8[off + 2] | (u8[off + 3] << 8);
  if ((h1 & 0xF800) !== 0xF000 || (h2 & 0xF800) !== 0xF800) return null;
  let o = ((h1 & 0x7FF) << 12) | ((h2 & 0x7FF) << 1);
  if (o & 0x400000) o -= 0x800000;
  return 0x08000000 + off + 4 + o;
}

/** exact written-byte map {offset -> value} from the trace (write() calls + per-feature diffs) */
function writtenMap(r) {
  const m = new Map();
  for (const w of r.trace.writes) for (let i = w.start; i < w.end && i < r.bytes.length; i++) m.set(i, r.bytes[i]);
  for (const f of r.trace.featureDiffs) for (const [a, b] of f.ranges) for (let i = a; i < b; i++) m.set(i, r.bytes[i]);
  return m;
}
/** bytes changed by a feature method that no write() call covered (direct typed-array stores) */
function directStores(r) {
  const covered = new Set();
  for (const w of r.trace.writes) for (let i = w.start; i < w.end; i++) covered.add(i);
  const out = [];
  for (const f of r.trace.featureDiffs) {
    const offs = [];
    for (const [a, b] of f.ranges) for (let i = a; i < b; i++) if (!covered.has(i)) offs.push(i);
    if (offs.length) out.push({ feature: f.feature, ranges: mapToRanges(offs).map(([a, b]) => ({ gba: gba(a), len: b - a, ...(BYTES ? { hex: Buffer.from(r.bytes.slice(a, b)).toString('hex') } : {}) })) });
  }
  return out;
}
/** offsets whose written value differs between two written maps (or is written in only one) */
function diffMaps(a, b) {
  const k = new Set([...a.keys(), ...b.keys()]);
  return mapToRanges([...k].filter((i) => a.get(i) !== b.get(i)));
}
function mapToRanges(keys) {
  const s = [...keys].sort((x, y) => x - y);
  const out = [];
  for (const k of s) { const last = out[out.length - 1]; if (last && last[1] === k) last[1]++; else out.push([k, k + 1]); }
  return out;
}
function mergeGap(ranges, gap) {
  const out = [];
  for (const r of ranges) { const last = out[out.length - 1]; if (last && r[0] - last[1] <= gap) last[1] = Math.max(last[1], r[1]); else out.push([...r]); }
  return out;
}
/** coalesce consecutive write() calls of one feature into blocks */
function coalesceWrites(trace, bytes) {
  const segs = [];
  for (const w of trace.writes) {
    const last = segs[segs.length - 1];
    if (last && last.feature === w.feature && last.end === w.start) { last.end = w.end; }
    else segs.push({ feature: w.feature, start: w.start, end: w.end });
  }
  for (const s of segs) s.hex = S2_KEYS.has(s.start) ? `<s2 blob ${gba(s.start)}, see tools/re/out-qol-blobs/s2/>` : Buffer.from(bytes.slice(s.start, s.end)).toString('hex');
  return segs;
}

function main() {
  const romA = q.debugSynthNameTables(q.synthRom(0x800000, 1));
  const romB = q.debugSynthNameTables(q.synthRom(0x800000, 2));
  const defA = q.patchTraced(romA, {});
  const defB = q.patchTraced(romB, {});
  const results = [];
  const writesOut = {};
  const listings = [];
  const featureRows = [];
  for (const [label, o] of VARIANTS) {
    const ra = q.patchTraced(romA, o);
    const rb = q.patchTraced(romB, o);
    const changed = mergeGap(q.diffRanges(defA.bytes, ra.bytes), GAP);
    const changedBytes = q.diffRanges(defA.bytes, ra.bytes).reduce((n, [a, b]) => n + b - a, 0);
    const wa = writtenMap(ra), wb = writtenMap(rb), w0 = writtenMap(defA);
    // written ranges, excluding the bytes the default run writes identically (banner + its pointer)
    const own = [...wa.keys()].filter((k) => !(w0.has(k) && w0.get(k) === wa.get(k) && defA.bytes[k] === ra.bytes[k]));
    const written = mapToRanges(own);
    // content dependence between fills
    const dep = [];
    const keys = new Set([...wa.keys(), ...wb.keys()]);
    for (const k of keys) if (wa.get(k) !== wb.get(k)) dep.push(k);
    const allocs = ra.trace.allocs.filter((a) => a.feature !== '(constructor)').map((a) => ({ feature: a.feature, region: a.region === 'dacoEndROM' ? 'data' : 'code', start: a.start, end: a.end, len: a.end - a.start }));
    const fixed = written.filter(([a]) => region(a) === 'fixed');
    const bl = [];
    for (const [a, b] of fixed) if (b - a <= 256) for (let i = a; i + 4 <= b; i += 2) { const t = decodeBL(ra.bytes, i); if (t !== null && region(t - 0x08000000) !== 'fixed') { bl.push([i, t]); } }
    results.push({
      label, options: o, calls: ra.trace.calls.filter((c) => c.depth === 0).map((c) => c.feature),
      changed, changedBytes, written, writtenBytes: own.length, fixed, allocs, bl,
      contentDependent: mapToRanges(dep),
      codeEnd: Math.max(CODE_BASE, ...allocs.filter((x) => x.region === 'code').map((x) => x.end - 0x08000000)),
      dataEnd: Math.max(DATA_BASE + 0x3D, ...allocs.filter((x) => x.region === 'data').map((x) => x.end - 0x08000000)),
    });
    listings.push(renderListing(label, ra));
    featureRows.push(...featureTableRows(label, ra, written));
    writesOut[label] = { options: o, writes: coalesceWrites(ra.trace, ra.bytes).map((s) => ({ feature: s.feature, gba: gba(s.start), file: hx(s.start), len: s.end - s.start, region: region(s.start), ...(BYTES ? { hex: s.hex } : {}) })), allocations: allocs.map((a) => ({ ...a, start: hx(a.start), end: hx(a.end) })), directStores: directStores(ra) };
  }

  // byte-0 dependence of the Weapon Box (skullKeyToRandomWeapon reads rom[weaponBansAddr & ~0x08000000], i.e. rom[0] when no bans)
  const wb = {};
  for (const b0 of [0x2E, 58, 59, 0xFF]) {
    const r = Uint8Array.from(romA); r[0] = b0;
    wb[b0] = writtenMap(q.patchTraced(r, { enableWeaponBox: true }));
  }
  const wbDiff = (x, y) => mergeGap(diffMaps(wb[x], wb[y]), GAP).map(rangeLabel).join(' ');
  const byte0 = {
    '0x2E vs 58': wbDiff(0x2E, 58), '58 vs 59': wbDiff(58, 59), '59 vs 0xFF': wbDiff(59, 0xFF),
  };
  // name-table dependence of the ban renames: same options on a ROM whose synthetic names are different
  const romC = Uint8Array.from(romA);
  const alt = q.debugSynthNameTables(q.synthRom(0x800000, 1));
  for (const t of alt.synthLayout) for (let i = t.start; i < t.end; i++) if (romC[i] >= 0x61 && romC[i] <= 0x7A) romC[i] = romC[i] - 0x20; // upper-case the names
  const banOpt = { soulBans: { red: ['Bat'] } };
  const nameDep = mergeGap(diffMaps(writtenMap(q.patchTraced(romA, banOpt)), writtenMap(q.patchTraced(romC, banOpt))), GAP).map(rangeLabel);

  // overlap with Fuse
  let fuse = null;
  if (fs.existsSync(FUSE)) {
    const j = JSON.parse(fs.readFileSync(FUSE, 'utf8'));
    const union = new Map();
    for (const r of results) for (const [a, b] of r.written) for (let i = a; i < b; i++) { if (!union.has(i)) union.set(i, new Set()); union.get(i).add(r.label); }
    for (const [a, b] of mapToRanges(writtenMap(defA).keys())) for (let i = a; i < b; i++) { if (!union.has(i)) union.set(i, new Set()); union.get(i).add('(always: banner)'); }
    fuse = [];
    for (const pr of j.patchedRanges) {
      const s = parseInt(pr.start, 16) - 0x08000000, e = parseInt(pr.endExclusive, 16) - 0x08000000;
      const hits = new Set();
      let n = 0;
      for (let i = s; i < e; i++) if (union.has(i)) { n++; for (const l of union.get(i)) hits.add(l); }
      if (n) fuse.push({ fuse: `${pr.start}-${pr.end}`, feature: pr.feature, optionKey: pr.optionKey, when: pr.writtenWhen, presets: pr.presets || [], addressKind: pr.addressKind, overlapBytes: n, qolOptions: [...hits] });
    }
    fuse.sort((x, y) => parseInt(x.fuse, 16) - parseInt(y.fuse, 16));
    // near misses (QoL write within 16 bytes of a Fuse write, without overlapping)
    const near = [];
    const qolRanges = mapToRanges(union.keys());
    for (const pr of j.patchedRanges) {
      const s = parseInt(pr.start, 16) - 0x08000000, e = parseInt(pr.endExclusive, 16) - 0x08000000;
      for (const [a, b] of qolRanges) {
        const dist = b <= s ? s - b : a >= e ? a - e : -1;
        if (dist >= 0 && dist <= 16) near.push({ fuse: `${pr.start}-${pr.end}`, feature: pr.feature, presets: pr.presets || [], qol: rangeLabel([a, b]), qolOptions: [...union.get(a)], gapBytes: dist });
      }
    }
    const free = [];
    for (const fr of j.freeSpaceRegions) {
      const s = parseInt(fr.start, 16) - 0x08000000, e = parseInt(fr.endExclusive, 16) - 0x08000000;
      let n = 0; const hits = new Set();
      for (const [a, b] of qolRanges) { const lo = Math.max(a, s), hi = Math.min(b, e); if (hi > lo) { n += hi - lo; for (const l of union.get(a)) hits.add(l); } }
      free.push({ region: `${fr.start}-${fr.end}`, usedBy: fr.usedBy, overlapBytes: n, qolOptions: [...hits] });
    }
    fuse = { overlaps: fuse, near, free };
  }

  const md = renderMd(results, defA, byte0, nameDep, fuse);
  if (opt('--md')) fs.writeFileSync(opt('--md'), md); else process.stdout.write(md);
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ gap: GAP, default: mapToRanges(writtenMap(defA).keys()).map(rangeLabel), results: results.map((r) => ({ ...r, changed: r.changed.map(rangeLabel), written: r.written.map(rangeLabel), fixed: r.fixed.map(rangeLabel), contentDependent: r.contentDependent.map(rangeLabel), bl: r.bl.map(([a, t]) => `${gba(a)}->${hx(t)}`), allocs: r.allocs.map((a) => ({ ...a, start: hx(a.start), end: hx(a.end) })), codeEnd: gba(r.codeEnd), dataEnd: gba(r.dataEnd) })), byte0, nameDep, fuse }, null, 1));
  if (opt('--listing')) fs.writeFileSync(opt('--listing'), ['qol-diffmap.js --listing: every byte block written by the CopperSoul QoL patcher, per option (alone), on synthetic',
    'fill A (seed 1) + [DEBUG-SYNTH] name tables. Code is ARMv4T Thumb; disassembly by tools/re/thumb-disasm.js. Allocated',
    'blocks move when other features are enabled (allocator is sequential), so BL targets / pointers inside them change.',
    'Literal pools of vanilla code are NOT available (synthetic ROM) and show as random words.' + (BYTES ? '' : ' Byte columns and data bytes left out (--bytes).'), ''].concat(listings).join(NL));
  if (opt('--features-md')) fs.writeFileSync(opt('--features-md'), ['| option | GBA address | file offset | len | bytes | meaning (decoded) |', '|---|---|---|---|---|---|', ...featureRows].join(NL) + NL);
  if (opt('--writes')) fs.writeFileSync(opt('--writes'), JSON.stringify({ note: 'qol-diffmap.js: coalesced $M.write() calls per variant on synthetic fill A (seed 1) with [DEBUG-SYNTH] name tables; addresses of allocated blocks depend on which features run. directStores = bytes stored without write() (ban renames, doppelganger palette indices).' + (BYTES ? '' : ' Written bytes left out (run with --bytes into tools/re/out-*/ for them).'), default: coalesceWrites(defA.trace, defA.bytes).map((s) => ({ feature: s.feature, gba: gba(s.start), len: s.end - s.start, ...(BYTES ? { hex: s.hex } : {}) })), variants: writesOut }, null, 1));
  q.closeEnv();
}

function isText(u8) {
  let p = 0;
  for (const c of u8) if ((c >= 0x20 && c < 0x7F) || c === 6 || c === 10 || c === 1 || c === 0) p++;
  return u8.length >= 4 && p / u8.length > 0.9 && u8.some((c) => c >= 0x41);
}
function textRepr(u8) {
  return '"' + Array.from(u8).map((c) => (c >= 0x20 && c < 0x7F && c !== 0x22 && c !== 0x5C ? String.fromCharCode(c) : BS + 'x' + c.toString(16).padStart(2, '0'))).join('') + '"';
}
function disasmLines(bytes, base) {
  if (!thumb) return [BYTES ? Buffer.from(bytes).toString('hex') : `  ${bytes.length} bytes (no disassembler)`];
  const lines = thumb.disasm(bytes, base, {});
  if (BYTES) return thumb.format(lines).split(NL);
  return lines.map((l) => (l.size === 0 ? l.text : `  ${hx(l.addr).padEnd(11)} ${l.text}`));
}
/** segments = maximal runs of written bytes (write() calls and direct stores), in address order */
function writtenSegments(r) {
  return mapToRanges(writtenMap(r).keys());
}
function renderListing(label, r) {
  const L = [`==== ${label} ====`, `methods: ${r.trace.calls.map((c) => '  '.repeat(c.depth) + c.feature).join(', ') || '-'}`];
  const allocs = r.trace.allocs.map((a) => ({ ...a, s: a.start - 0x08000000, e: a.end - 0x08000000 }));
  for (const [a, b] of writtenSegments(r)) {
    const bytes = r.bytes.slice(a, b);
    const al = allocs.filter((x) => x.s < b && x.e > a).map((x) => `${x.region === 'dacoEndROM' ? 'data' : 'code'} alloc ${hx(x.start)}-${hx(x.end)} by ${x.feature}`);
    L.push(`-- ${gba(a)} (file ${hx(a)}) len ${b - a} [${region(a)}]${al.length ? ' ' + al.join('; ') : ''}`);
    if (S2_KEYS.has(a)) { L.push(`   s2 blob (Shanoa data, see tools/re/out-qol-blobs/s2/) sha1 ${require('crypto').createHash('sha1').update(bytes).digest('hex')}`); continue; }
    if (b - a > 4096) { L.push(BYTES ? `   ${b - a} bytes, first 64: ${Buffer.from(bytes.slice(0, 64)).toString('hex')}` : `   ${b - a} bytes`); continue; }
    if (isText(bytes)) { L.push('   text ' + textRepr(bytes)); continue; }
    if (b - a === 4 && decodeBL(r.bytes, a) === null) {
      const w = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
      if (w >= 0x08000000 && w < 0x0A000000) { L.push(`   .word ${hx(w)}  (pointer${region(w - 0x08000000) !== 'fixed' ? ' to allocated ' + region(w - 0x08000000) : ''})`); continue; }
    }
    if (region(a) === 'data') { if (BYTES) for (let i = 0; i < bytes.length; i += 32) L.push('   ' + Buffer.from(bytes.slice(i, i + 32)).toString('hex')); else L.push(`   ${b - a} bytes of data`); continue; }
    for (const line of disasmLines(bytes, 0x08000000 + a)) L.push(' ' + line);
  }
  L.push('');
  return L.join(NL);
}
// data sites whose meaning is known from the patch source (file offsets)
const KNOWN_DATA = {
  0x2097D8: '16 x BGR555 palette (Shanoa colours, from 16 RGB triples via #r2)',
  0x507128: '59 x .word: weapon description string pointers (string-table entries 380..438) -> generated texts in data region',
  0x5072C8: '55 x .word: red soul description string pointers (entries 484..538) -> generated texts in data region',
  0x1C6A44: '64 B 4bpp graphics (INFERRED: Weapon Box icon tiles)',
  0x1C6C44: '64 B 4bpp graphics (INFERRED: Weapon Box icon tiles)',
  0x5211E1: 'entity-record bytes 04 07 00 37 00 02 00 (INFERRED: the help text\'s "second candle is replaced by Skula")',
};
function featureTableRows(label, r, writtenOwn) {
  const rows = [];
  // merge gaps <= 3 (ban renames are direct stores, detected by diff, so bytes rewritten with the same value split them)
  let s2n = 0, s2bytes = 0;
  const songs = [];
  const SONG_TABLE = 0x27CD38; // $1.BASE_ADDRESS - 0x08000000
  for (const [a, b] of mergeGap(writtenOwn.filter(([x]) => region(x) === 'fixed'), 3)) {
    if (region(a) !== 'fixed') continue;
    if (S2_KEYS.has(a) || S2_KEYS.has(a - 1)) { s2n++; s2bytes += b - a; continue; } // summarised below
    const bytes = r.bytes.slice(a, b);
    const word = b - a === 4 ? (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0 : null;
    let meaning;
    if (word !== null && a >= SONG_TABLE && a < SONG_TABLE + 8 * 512 && (a - SONG_TABLE) % 8 === 0 && word >= 0x08000000 && word < 0x0A000000) {
      songs.push(`#${(a - SONG_TABLE) / 8}=${hx(word)}`); continue; // summarised below
    }
    if (KNOWN_DATA[a]) meaning = KNOWN_DATA[a];
    else if (b - a === 4 && decodeBL(r.bytes, a) !== null) { const t = decodeBL(r.bytes, a); meaning = `bl ${hx(t)} (${region(t - 0x08000000) === 'code' ? 'hook into allocated code' : 'vanilla'})`; }
    else if (word !== null && word >= 0x08000000 && word < 0x0A000000) meaning = `.word ${hx(word)} (pointer${region(word - 0x08000000) !== 'fixed' ? ' to allocated ' + region(word - 0x08000000) + ' block' : ''})`;
    else if (isText(bytes)) meaning = 'text ' + textRepr(bytes);
    else if (b - a <= 32 && thumb) meaning = thumb.disasm(bytes, 0x08000000 + a, { literalPools: false }).map((l) => l.text).join('; ');
    else meaning = `${b - a} bytes data`;
    const hex = Buffer.from(bytes).toString('hex');
    rows.push(`| ${label} | ${gba(a)} | ${hx(a)} | ${b - a} | ${hex.length > 80 ? hex.slice(0, 80) + '...' : hex} | ${meaning.split('|').join(BS + '|')} |`);
  }
  if (songs.length) rows.push(`| ${label} | 0x0827CD38 + 8*i | 0x27CD38 + 8*i | ${songs.length} x 4 | | song/SFX header pointer table (0x0827CD38, 8-byte entries): ${songs.join(' ')} |`);
  if (s2n) rows.push(`| ${label} | (${s2n} ranges) | | ${s2bytes} | | the 87 s2 Shanoa blobs, verbatim (docs/re/qol-blobs/s2/) |`);
  return rows;
}

function renderMd(results, defA, byte0, nameDep, fuse) {
  const L = [];
  L.push(`<!-- generated by: node tools/re/qol-diffmap.js (merge gap ${GAP}) -->`);
  L.push(`Default-options output vs input: ${mapToRanges(writtenMap(defA).keys()).map(rangeLabel).join(', ')} (banner string + its pointer; always written).`);
  L.push('');
  L.push('| option (alone) | methods called | changed vs defaults (merged gap ' + GAP + ') | changed bytes | fixed sites written (exact) | allocations (region, start, len) | content-dependent bytes (fill A vs B) |');
  L.push('|---|---|---|---|---|---|---|');
  for (const r of results) {
    const allocs = r.allocs.map((a) => `${a.region}@${hx(a.start)}+${a.len}`).join(' ');
    const cap = (s, n = 1400) => (s.length > n ? s.slice(0, n) + ` ... (truncated at ${n} of ${s.length} chars; complete lists via --json; bytes via --writes with --bytes)` : s);
    L.push(`| ${r.label} | ${r.calls.join(', ') || '-'} | ${cap(compact(r.changed)) || '(none)'} | ${r.changedBytes} | ${cap(compact(r.fixed)) || '-'} | ${cap(allocs) || '-'} | ${r.contentDependent.length ? r.contentDependent.map(rangeLabel).join(' ') : 'none'} |`);
  }
  L.push('');
  L.push('BL hooks into allocated code (fixed site -> target), per option:');
  L.push('');
  for (const r of results) if (r.bl.length) L.push(`- ${r.label}: ${r.bl.map(([a, t]) => `${gba(a)} -> ${hx(t)}`).join(', ')}`);
  L.push('');
  L.push('Free-region high-water marks (end of last allocation, exclusive):');
  L.push('');
  for (const r of results) L.push(`- ${r.label}: code ${gba(r.codeEnd)}, data ${gba(r.dataEnd)}`);
  L.push('');
  L.push('Weapon Box dependence on input byte 0 (no weapon bans => rom[0] is compared with 59 weapons):');
  for (const [k, v] of Object.entries(byte0)) L.push(`- rom[0] ${k}: ${v || 'identical'}`);
  L.push('');
  L.push(`Ban-rename dependence on ROM name text (same options, name tables upper-cased): ${nameDep.join(' ') || 'identical'}`);
  if (fuse) {
    L.push('');
    L.push('Overlap of QoL-written bytes (union of all variants above) with Fuse ROM writes (docs/re/fuse-rom-usage.json):');
    L.push('');
    L.push('| Fuse range | Fuse feature | Fuse option / when | Fuse presets | overlapping bytes | QoL options writing there |');
    L.push('|---|---|---|---|---|---|');
    for (const f of fuse.overlaps) L.push(`| ${f.fuse} | ${f.feature} | ${f.optionKey} / ${f.when || ''} | ${f.presets.join(', ')} | ${f.overlapBytes} | ${f.qolOptions.join('; ')} |`);
    if (!fuse.overlaps.length) L.push('| (none) | | | | 0 | |');
    L.push('');
    L.push('Near misses (QoL written range within 16 bytes of a Fuse range, no overlap):');
    L.push('');
    for (const n of fuse.near) L.push(`- QoL ${n.qol} (${n.qolOptions.join('; ')}) is ${n.gapBytes} B from Fuse ${n.fuse} "${n.feature}" [presets: ${n.presets.join(', ') || '-'}]`);
    L.push('');
    L.push('Fuse free-space regions touched by QoL writes:');
    L.push('');
    for (const fr of fuse.free) if (fr.overlapBytes) L.push(`- ${fr.region} (${fr.usedBy}): ${fr.overlapBytes} B (${fr.qolOptions.join('; ')})`);
    if (!fuse.free.some((fr) => fr.overlapBytes)) L.push('- none');
  }
  return L.join('\n') + '\n';
}

main();
