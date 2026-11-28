#!/usr/bin/env node
'use strict';
/*
 * fuse-logic-run.js - drive the ORIGINAL Fuse randomizer core (page version 20260913, the /beta/ build) far enough to observe
 * its logic / item placement on a SYNTHETIC ROM, and extract a placement "spoiler" from the output bytes.
 * Companion of docs/re/fuse-logic.md.
 *
 * !! DEBUG / ANALYSIS ONLY !!  No game ROM exists in this project and none may be downloaded.
 *   - The input is an 8 MiB xorshift-filled buffer (same generator as tools/re/fuse-headless.js syntheticRom()).
 *   - [DEBUG-SYNTH] The entity-type byte (+5) of every item-location entity is forced to 4 (pickup) so that
 *     the item write-back stage does not abort (same trick as fuse-headless.js --debug-synth-item-entities).
 *   - The input checksum is NOT checked (Randomizer.randomize is called directly, like fuse-headless engine
 *     'direct' with FUSE_DEBUG_SKIP_CHECKSUM=1).
 *   - Randomizer.randomize (ne) is unmodified. It throws at the first stage that needs real ROM structures
 *     (with enemy=Vanilla: the Grahm book-text stage, pretty/fuse.js:4952). Item placement has already been
 *     written by then, so the working copy of the ROM is captured by wrapping Array[Byte].clone (En.prototype.V)
 *     and read back. Anything after the crash point is NOT represented. Options that randomize rooms before
 *     placement (enemy rando) crash earlier on synthetic data; use enemy=Vanilla for placement studies.
 *
 * Usage:
 *   node tools/re/fuse-logic-run.js run   "<query>" [--seed N] [--json out.json]
 *   node tools/re/fuse-logic-run.js stats "<query>" [--seeds 1..200] [--json out.json]
 *   node tools/re/fuse-logic-run.js depth "<query>" [--seed N]     location weight table (Randomizer Qt + weight)
 *
 * <query> uses share-link keys (e.g. "logic=VeryRandom&panther=ExtraFairRand"); seed in the query is ignored.
 * Gap G1: every command accepts --rom <file.gba> (user-supplied dump or [DEBUG-SYNTH-WORLD] buffer) instead of the
 * synthetic fill, e.g.  node tools/re/fuse-logic-run.js stats "" --seeds 1..200 --rom <dump>  (preset queries:
 * node tools/re/fuse-headless.js --presets prints each preset's option string).
 */
const fs = require('fs');
const path = require('path');
const rw = require(path.join(__dirname, 'fuse-rom-writes.js'));

const ROM_SIZE = 0x800000;
const hex = (v, w = 3) => (v >>> 0).toString(16).toUpperCase().padStart(w, '0');

let CORE = null;
function core() {
  if (CORE) return CORE;
  const c = rw.loadCore();
  const R = c.R;
  // capture the working clone made by ne (t = n.LF.V(), pretty/fuse.js:1932)
  const En = R('En');
  const origV = En.prototype.V;
  c.lastClone = null;
  En.prototype.V = function () { const r = origV.apply(this, arguments); if (this.b && this.b.length === ROM_SIZE) c.lastClone = r; return r; };
  // static tables
  const it = (x) => { const o = []; const i = x.o(); while (i.j()) o.push(i.i()); return o; };
  c.locs = it(R('Xm().pi')).map((kv) => kv.D()).sort((a, b) => a.Sd - b.Sd)
    .map((v) => ({ id: v.Sd, key: 'item_' + v.Sd.toString(16).padStart(2, '0'), addr: v.Fz, area: v.ql.Uj, name: v.Ez }));
  c.items = new Map(it(R('Zv()').pi).map((kv) => kv.D()).map((v) => [(v.wk << 8) | v.Vg, v.JD]));
  c.IH = R('Vu().aI'); // pickup entity type
  CORE = c;
  return c;
}

function parseQuery(q) {
  const o = {};
  for (const p of String(q || '').replace(/^.*\?/, '').split('&')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); }
  delete o.seed; delete o.v;
  return o;
}

function syntheticRom(c) {
  const b = new Uint8Array(ROM_SIZE);
  let x = 0x12345678;
  for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 0xff; }
  for (const l of c.locs) b[(l.addr & 0x1ffffff) + 5] = c.IH; // [DEBUG-SYNTH]
  return b;
}

let SYN = null;
// Gap G1: --rom <file> (a user-supplied dump, never committed, or a [DEBUG-SYNTH-WORLD] buffer from
// tools/re/golden-synth-world.js) replaces the synthetic fill; no [DEBUG-SYNTH] forcing is applied then.
let ROM_FILE = null;
function setRomFile(p) { ROM_FILE = p; SYN = null; }
function runOnce(values, seed) {
  const c = core();
  const R = c.R;
  if (!SYN) {
    if (ROM_FILE) { const raw = fs.readFileSync(ROM_FILE); SYN = new Uint8Array(ROM_SIZE); SYN.set(raw.subarray(0, Math.min(raw.length, ROM_SIZE))); } else SYN = syntheticRom(c);
  }
  const { settings, effective } = rw.buildSettings(R, { values, seed });
  const En = R('En');
  const rom = new En(ROM_SIZE);
  rom.b.set(SYN);
  const nLog = c.consoleLines.length;
  c.lastClone = null;
  let error = null;
  try {
    R('ne')(new (R('Zt'))(rom, R('Qn().pD'), R('Qn().nD'), R('Qn().fD'), R('(Pt || (Pt = new Rt), Pt.CF)'), settings, R('Ps().Wz')));
  } catch (e) { error = (e && e.$classData ? e.$classData.name + ': ' : '') + String(e && (e.wu !== undefined ? e.wu : e.message) || e); }
  const log = c.consoleLines.slice(nLog);
  const out = c.lastClone ? c.lastClone.b : null;
  const placements = out ? c.locs.map((l) => {
    const o = l.addr & 0x1ffffff;
    const code = ((out[o + 6] & 0xff) << 8) | (out[o + 10] & 0xff);
    return { ...l, code, item: c.items.get(code) || ('?' + hex(code)) };
  }) : [];
  return { effective, seed, error, log, placements };
}

const PROG = new Map([[0x601, 'Float'], [0x602, 'GiantBat'], [0x603, 'Panther'], [0x701, 'Undine'], [0x702, 'Skula'], [0x612, 'Rush(Devil)'], [0x613, 'Rush(Manticore)'], [0x614, 'Rush(Curly)'],
  [0x801, 'Backdash'], [0x802, 'Slide'], [0x803, 'DoubleJump'], [0x804, 'Kicker'], [0x805, 'HighJump'], [0x806, 'TimeStop'], [0x21a, 'Book1'], [0x21b, 'Book2'], [0x21c, 'Book3']]);

function summarize(r) {
  const prog = r.placements.filter((p) => PROG.has(p.code)).map((p) => ({ key: p.key, area: p.area, loc: p.name, item: PROG.get(p.code) }));
  return { prog };
}

function cmdRun(q, seed, json) {
  const r = runOnce(parseQuery(q), seed);
  const s = summarize(r);
  console.log('effective non-default:', JSON.stringify(Object.fromEntries(Object.entries(r.effective))));
  console.log('stopped at:', r.error || '(completed)');
  console.log('--- generation console ---');
  console.log(r.log.join('\n'));
  console.log('--- placement read back from output bytes (+6 type, +10 index) ---');
  for (const p of r.placements) console.log(`${p.key} ${hex(p.addr, 8)} ${p.area.padEnd(16)} ${p.name.padEnd(36)} -> ${hex(p.code)} ${p.item}`);
  console.log('--- progression ---');
  for (const p of s.prog) console.log(`${p.item.padEnd(16)} ${p.key} ${p.area} - ${p.loc}`);
  if (json) fs.writeFileSync(json, JSON.stringify({ ...r, summary: s }, null, 1));
}

function cmdStats(q, a, b, json) {
  const values = parseQuery(q);
  const agg = { runs: 0, errorsBeforePlacement: 0, progCount: {}, pantherCat: {}, shuffled: [], firstProgArea: {}, placedPerSeed: [], dracSoulArea: {}, failedToPlace: 0 };
  const PANTHER_VANILLA = 'item_66';
  const t0 = Date.now();
  for (let seed = a; seed <= b; seed++) {
    const r = runOnce(values, seed);
    agg.runs++;
    if (!r.placements.length) { agg.errorsBeforePlacement++; continue; }
    const s = summarize(r);
    const counts = {};
    for (const p of s.prog) counts[p.item] = (counts[p.item] || 0) + 1;
    for (const [k, v] of Object.entries(counts)) { agg.progCount[k] = agg.progCount[k] || {}; agg.progCount[k][v] = (agg.progCount[k][v] || 0) + 1; }
    for (const k of ['Float', 'GiantBat', 'Panther', 'Undine', 'Skula', 'Backdash', 'Slide', 'DoubleJump', 'Kicker', 'HighJump', 'TimeStop', 'Book1', 'Book2', 'Book3']) if (!counts[k]) { agg.progCount[k] = agg.progCount[k] || {}; agg.progCount[k][0] = (agg.progCount[k][0] || 0) + 1; }
    const pl = r.log.filter((l) => /^(Placed|Ex placed|Fallback placed|Leftover placed|Ex leftover placed) /.test(l));
    const firstPanther = pl.length && /Placed (Panther|603) /.test(pl[0]);
    const pan = s.prog.filter((p) => p.item === 'Panther');
    const cat = pan.length === 0 ? 'absent' : firstPanther ? 'first' : pan.some((p) => p.key === PANTHER_VANILLA) ? 'vanilla(item_66)' : 'random';
    agg.pantherCat[cat] = (agg.pantherCat[cat] || 0) + 1;
    const sh = r.log.find((l) => /^Shuffled \d+ time/.test(l));
    if (sh) agg.shuffled.push(+sh.match(/\d+/)[0]);
    if (r.log.some((l) => /Failed to place all items/.test(l))) agg.failedToPlace++;
    if (pl.length) { const m = pl[0].match(/ at (\w+) - /) || pl[0].match(/ at ([0-9a-f]{2})$/); const k = m ? m[1] : '?'; agg.firstProgArea[k] = (agg.firstProgArea[k] || 0) + 1; }
    agg.placedPerSeed.push(s.prog.length);
  }
  agg.ms = Date.now() - t0;
  if (agg.shuffled.length) { const v = agg.shuffled; agg.shuffledSummary = { min: Math.min(...v), max: Math.max(...v), mean: +(v.reduce((x, y) => x + y, 0) / v.length).toFixed(2) }; delete agg.shuffled; }
  const pp = agg.placedPerSeed; agg.progressionPlacedPerSeed = { min: Math.min(...pp), max: Math.max(...pp), mean: +(pp.reduce((x, y) => x + y, 0) / pp.length).toFixed(2) }; delete agg.placedPerSeed;
  console.log(JSON.stringify({ query: values, seeds: `${a}..${b}`, ...agg }, null, 1));
  if (json) fs.writeFileSync(json, JSON.stringify({ query: values, seeds: `${a}..${b}`, ...agg }, null, 1));
}

function cmdDepth(q, seed) {
  // Re-evaluates Randomizer.Qt (location depth, pretty/fuse.js:1828-1925) on the vanilla requirement map pD (m31),
  // i.e. without area-rando overrides, and prints 100*(depth+1)^w for the chosen weight.
  const c = core();
  const R = c.R;
  const { settings } = rw.buildSettings(R, { values: parseQuery(q), seed });
  const depth = R('Qt');
  const rnd = new (R('Zt'))(null, R('Qn().pD'), R('Qn().nD'), R('Qn().fD'), null, settings, R('Ps().Wz'));
  const w = settings.jb.op(); // weight option field of YS (RandoOptions)
  console.log('key        depth  weight(w=' + w + ')  area - location');
  for (const l of c.locs) {
    const d = depth(rnd, l.key, R('Qn().pD'));
    console.log(`${l.key}  ${String(Math.round(d * 100) / 100).padStart(5)}  ${String(Math.trunc(100 * Math.pow(Math.fround(d + 1), w))).padStart(8)}  ${l.area} - ${l.name}`);
  }
}

function main(argv) {
  const cmd = argv[0];
  const q = argv[1] || '';
  const get = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  if (get('--rom', null)) setRomFile(get('--rom', null));
  if (cmd === 'run') return cmdRun(q, +get('--seed', 0) | 0, get('--json', null));
  if (cmd === 'stats') { const [a, b] = String(get('--seeds', '1..100')).split('..').map(Number); return cmdStats(q, a, b, get('--json', null)); }
  if (cmd === 'depth') return cmdDepth(q, +get('--seed', 0) | 0);
  console.error('usage: fuse-logic-run.js run|stats|depth "<query>" [--seed N] [--seeds A..B] [--json f] [--rom file.gba]');
  process.exitCode = 2;
}

module.exports = { runOnce, parseQuery, summarize, core, setRomFile };
if (require.main === module) main(process.argv.slice(2));
