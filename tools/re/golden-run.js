#!/usr/bin/env node
'use strict';
/*
 * golden-run.js - Gap G1: golden reference runs of the ORIGINAL Fuse randomizer and CopperSoul QoL
 * patcher on the user's own, legally dumped ROM, stored as a hash-only regression oracle.
 *
 * Documentation: docs/re/fuse-pipeline.md section "Gap G1 resolution" (schema, commands, status).
 *
 * The project has NO game ROM and none may be downloaded. This script never downloads anything, never
 * writes ROM bytes into the project (outputs stay in memory), and stores only hashes, changed-range
 * lists, counts and Fuse's own console log (its de-facto spoiler) under docs/re/golden/*.json.
 *
 * Steps (all use the original bundles through the existing harnesses):
 *   identity   size, CRC32, SHA-1, MD5, Fuse SimpleChecksum; asserts CRC32 == 35536183 (QoL help,
 *              pretty/qol.js 12383-12385) AND Fuse checksum == 0x8EC1D811 (pretty/fuse.js 5422).
 *   facts      counts derived from the ROM with the documented layouts (fuse-logic.md section 19):
 *              item-location entity kinds, BFS room graph from 0x0850EF9C / 0x0852320C, weapon icon ids,
 *              QoL ban-renamer name-table slot sizes. Numbers only.
 *   presets    tools/re/fuse-headless.js: IronSoul, CopperSoul2024, CopperSoul2026 (or --presets / --all-presets)
 *              x seeds (default 20). Engine 'direct' for every seed; engine 'ui' (unmodified bundle, the
 *              reference oracle) cross-checks every seed by default; stage trace for the first seed.
 *   options    default + every non-default value of every option (docs/re/fuse-settings.json, 106 values in 20260913)
 *              x --option-seeds (default 3); ui cross-check on the first seed.
 *   romwrites  tools/re/fuse-rom-writes.js run (3 presets) + sweep (137 configs; 136 for 20260531) with --rom, then
 *              tools/re/fuse-rom-usage-build.js on that sweep -> golden/fuse-rom-usage.real.json
 *              (and docs/re/fuse-rom-usage.json with --update-rom-usage).
 *   qol        tools/re/qol-headless.js on the vanilla ROM (presets + every option variant of
 *              docs/re/qol-writes.json, traced: per-feature ranges, ban-renamer stores), UI cross-check for
 *              the presets, then on Fuse outputs (QoL IronSoul on Fuse IronSoul, QoL CopperSoul on Fuse
 *              CopperSoul2024/2026; first --qol-fuse-seeds seeds) incl. overlap and patch-order checks.
 *
 * CLI
 *   node tools/re/golden-run.js --rom <your-dump.gba> [--out docs/re/golden] [--steps identity,facts,presets,options,romwrites,qol]
 *        [--seeds 20 | --seed-list 0,1,-1] [--option-seeds 3] [--presets A,B] [--all-presets]
 *        [--crosscheck all|first|none] [--trace-seeds 1] [--qol-fuse-seeds 5] [--spoilers all|first]
 *        [--ranges-all] [--option-ranges] [--option-filter REGEX] [--sweep-filter REGEX] [--skip-sweep]
 *        [--work <dir outside docs/>] [--update-rom-usage] [--quick]
 *   node tools/re/golden-run.js --verify --rom <your-dump.gba> [--golden docs/re/golden] [--steps presets,options,qol]
 *        re-runs the stored configurations and compares output SHA-1 / spoiler SHA-1 (exit 1 on any difference)
 *   node tools/re/golden-run.js --debug-synthetic-world [--out tools/re/out-golden-debug] [--quick] ...
 *        [DEBUG] smoke test of the whole pipeline on tools/re/golden-synth-world.js (NOT a ROM, NOT ground
 *        truth): identity assertions are reported but not enforced, Fuse runs with the checksum override,
 *        QoL runs with [DEBUG-SYNTH] name tables. Refuses to write into docs/re/golden.
 *   The ROM path may also come from the environment variable AOS_ROM.
 *
 * Exit codes: 0 ok, 1 failures (generation errors, engine disagreement, verify mismatch), 2 usage,
 *             3 ROM identity mismatch (wrong / bad dump; nothing is run).
 *
 * Library: const g = require('./tools/re/golden-run.js');
 *   g.romIdentity(bytes), g.crc32(bytes), g.romFacts(bytes), g.changedRanges(a, b), g.compareWithGolden(entry, outBytes, spoilerLines)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DOCS_RE = path.join(ROOT, 'docs', 're');
const DEFAULT_GOLDEN = path.join(DOCS_RE, 'golden');
const DEFAULT_DEBUG_OUT = path.join(__dirname, 'out-golden-debug');
const FUSE_BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const QOL_BUNDLE = path.join(ROOT, 'research', 'qol', 'assets', 'index-BvE3OyEr.js');
const SETTINGS_JSON = path.join(DOCS_RE, 'fuse-settings.json');
const QOL_WRITES_JSON = path.join(DOCS_RE, 'qol-writes.json');
const NODE = process.execPath;

/** Expected identity of the supported input (USA "Castlevania: Aria of Sorrow"). */
const EXPECTED = {
  crc32: 0x35536183, // QoL help text "35536183" (research/pretty/qol.js 12383-12385); the QoL code never checks it
  fuseChecksum: -1899898863, // 0x8EC1D811 = aosrando.SimpleChecksum$.OQ (research/pretty/fuse.js 5422), warning only on the site
  size: 0x800000, // INFERRED (Fuse normalises to 8 MiB, pretty/fuse.js 5997-6019)
};
const SOUL_PRESETS = ['IronSoul', 'CopperSoul2024', 'CopperSoul2026'];
const DEFAULT_SEEDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 42, 1234, 4242, 12345, 31337, 20260531, 2147483647, -1, -77, -2147483648];
const DEFAULT_OPTION_SEEDS = [0, 12345, -1];
const QOL_ON_FUSE = { IronSoul: 'IronSoul', CopperSoul2024: 'CopperSoul', CopperSoul2026: 'CopperSoul' }; // QoL preset paired with each Fuse preset (qol-options.md "Expected input")

// ------------------------------------------------------------------------------------------------
// hashing / ranges
// ------------------------------------------------------------------------------------------------
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
/** Standard reflected CRC-32 (same as the QoL page's Jn, pretty/qol.js 10869-10882). */
function crc32(u8) { let c = -1; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
const sha1 = (u8) => crypto.createHash('sha1').update(u8).digest('hex');
const md5 = (u8) => crypto.createHash('md5').update(u8).digest('hex');
const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const hex8 = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
const gba = (off) => hex8(0x08000000 + off);

/** Byte ranges [start, endExclusive) (file offsets) where a and b differ; lengths may differ. */
function changedRanges(a, b) {
  const out = []; const n = Math.max(a.length, b.length);
  let i = 0;
  while (i < n) { if (a[i] === b[i]) { i++; continue; } let j = i + 1; while (j < n && a[j] !== b[j]) j++; out.push([i, j]); i = j; }
  return out;
}
/** Hash-only description of a changed-range list: [gbaStart, len, sha1(newBytes) first 12 hex]. */
function describeRanges(ranges, bytes, { full = true } = {}) {
  const rows = ranges.map(([s, e]) => [gba(s), e - s, sha1(bytes.subarray(s, e)).slice(0, 12)]);
  const changedBytes = ranges.reduce((t, [s, e]) => t + e - s, 0);
  const listSha1 = sha1(Buffer.from(JSON.stringify(rows)));
  return full ? { changedBytes, nRanges: rows.length, listSha1, ranges: rows } : { changedBytes, nRanges: rows.length, listSha1 };
}

// ------------------------------------------------------------------------------------------------
// identity + facts
// ------------------------------------------------------------------------------------------------
function romIdentity(bytes) {
  const fh = require('./fuse-headless.js');
  const norm = fh.normalizeRom(bytes);
  const fc = fh.fuseChecksum(norm);
  const c = crc32(bytes);
  return {
    size: bytes.length, sizeOk: bytes.length === EXPECTED.size,
    crc32: c.toString(16).padStart(8, '0'), crc32Ok: c === EXPECTED.crc32,
    sha1: sha1(bytes), md5: md5(bytes),
    fuseChecksum: fc, fuseChecksumHex: hex8(fc), fuseChecksumOk: fc === EXPECTED.fuseChecksum,
    expected: { crc32: EXPECTED.crc32.toString(16), fuseChecksumHex: hex8(EXPECTED.fuseChecksum), size: EXPECTED.size },
    bothOk: c === EXPECTED.crc32 && fc === EXPECTED.fuseChecksum,
  };
}

/**
 * Counts derived from the ROM with the layouts of docs/re/fuse-logic.md section 19 (harness code, not the
 * original): they settle INFERRED items (flag-pool headroom, enemy-rando draw volume, the signed icon-id
 * hazard, QoL renamer slot sizes) without storing any ROM bytes.
 */
function romFacts(bytes) {
  const n = bytes.length;
  const ok = (o, len = 1) => o >= 0 && o + len <= n;
  const u8 = (a) => { const o = a - 0x08000000; return ok(o) ? bytes[o] : null; };
  const u16 = (a) => { const o = a - 0x08000000; return ok(o, 2) ? bytes[o] | (bytes[o + 1] << 8) : null; };
  const u32 = (a) => { const o = a - 0x08000000; return ok(o, 4) ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0 : null; };
  const isRomPtr = (p) => p !== null && p >= 0x08000000 && p < 0x08000000 + n;
  const facts = { note: 'harness-derived counts (golden-run.js romFacts), layouts from docs/re/fuse-logic.md section 19; no ROM bytes' };
  // item-location entities (+5 kind; 4 = pickup)
  let locs = [];
  try { locs = require('./golden-synth-world.js').itemLocationAddresses(); } catch (e) { facts.itemLocationsError = e.message; }
  const kinds = {};
  for (const a of locs) { const k = u8(a + 5); kinds[k] = (kinds[k] || 0) + 1; }
  facts.itemLocations = { count: locs.length, kindHistogram: kinds, nonPickup: locs.length - (kinds[4] || 0), pickupFlagPool: 32, poolSufficient: locs.length - (kinds[4] || 0) <= 32 };
  // room graph BFS from the EnemyRandomizer roots (pretty 1778-1790)
  const EXCL = new Set([3, 33, 40, 54, 60, 69, 81, 106, 107, 108, 109, 110, 111, 112]);
  const queue = [0x0850EF9C, 0x0852320C]; const seen = new Set(queue);
  let roomsVisited = 0, roomsWithEntities = 0, enemies = 0, enemiesRandomizable = 0, pickups = 0, doors = 0, leftEdgeDoors = 0, badPointers = 0;
  const distinctIdsPerRoom = {};
  while (queue.length && roomsVisited < 5000) {
    const r = queue.shift(); roomsVisited++;
    const ent = u32(r + 20);
    if (ent && isRomPtr(ent)) {
      roomsWithEntities++;
      const ids = new Set();
      for (let k = 0, e = ent; k < 1024; k++, e += 12) {
        const x = u16(e), y = u16(e + 2);
        if (x === null || (x === 0x7FFF && y === 0x7FFF)) break;
        const kind = u8(e + 5), id = u8(e + 6);
        if (kind === 1) { enemies++; if (!EXCL.has(id)) { enemiesRandomizable++; ids.add(id); } }
        if (kind === 4) pickups++;
      }
      distinctIdsPerRoom[ids.size] = (distinctIdsPerRoom[ids.size] || 0) + 1;
    } else if (ent) badPointers++;
    const da = u32(r + 24), dc = u16(r + 28);
    if (!isRomPtr(da) || dc === null || dc > 64) { if (dc) badPointers++; continue; }
    for (let i = 0; i < dc; i++) {
      const d = da + 16 * i; const to = u32(d); doors++;
      const sx = u8(d + 4); if (sx === 0xFF) leftEdgeDoors++;
      if (isRomPtr(to) && !seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  facts.enemyRandoGraph = { roomsVisited, roomsWithEntities, enemyEntities: enemies, randomizableEnemyEntities: enemiesRandomizable, pickupEntities: pickups, doors, leftEdgeDoors, badPointers, distinctRandomizableIdsPerRoomHistogram: distinctIdsPerRoom, capped: roomsVisited >= 5000 };
  // weapon icon ids (read as signed bytes by WeaponStatRando, pretty 13462-13463 / gs 9186)
  let iconsGe128 = 0;
  for (let i = 0; i < 59; i++) { const v = u8(0x08505D3C + 28 * i + 2); if (v !== null && v >= 128) iconsGe128++; }
  facts.weaponIcons = { weapons: 59, iconIdAtLeast128: iconsGe128 };
  // QoL ban renamer #ti scan (pretty/qol.js 10738-10773): markers 01 00 from the table base, m <= 61440
  try {
    const q = require('./qol-headless.js');
    const Q = q.getInternals(); const groups = { ...Q.b, ...Q.R };
    facts.qolNameTables = q.NAME_TABLES.map((t) => {
      const entries = Math.max(...Object.values(groups[t.group])) - t.idBase + 1;
      const marks = [];
      for (let p = t.offset, m = 0; m <= 61440 && marks.length < entries + 1 && p + 1 < n; p++, m++) if (bytes[p] === 1 && bytes[p + 1] === 0) marks.push(p);
      const slots = []; for (let k = 0; k + 1 < marks.length; k++) slots.push(marks[k + 1] - marks[k]);
      return { table: t.key, base: gba(t.offset), entriesExpected: entries, markersFound: marks.length, slotLengths: slots };
    });
  } catch (e) { facts.qolNameTablesError = e.message; }
  facts.entryByte0Below59 = bytes[0] < 59; // QoL Weapon Box compiles its "no reroll" variant when rom[0] >= 59 (qol-engine.md 17.2)
  return facts;
}

// ------------------------------------------------------------------------------------------------
// configuration lists
// ------------------------------------------------------------------------------------------------
function optionConfigs() {
  const doc = JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8'));
  const configs = [{ id: 'default', query: {} }];
  for (const o of doc.options) {
    if (o.key.startsWith('ui:') || o.key === 'seed') continue;
    for (const v of o.values || []) {
      const val = typeof v === 'object' ? v.value : v;
      if (String(val) === String(o.default)) continue;
      configs.push({ id: `${o.key}=${val}`, query: { [o.key]: String(val) } });
    }
  }
  return { configs, presetOrder: doc.presetOrder || [] };
}
function qolVariants() {
  const doc = JSON.parse(fs.readFileSync(QOL_WRITES_JSON, 'utf8'));
  const out = [{ id: 'defaults', options: {} }, { id: 'preset CopperSoul', options: { preset: 'CopperSoul' } }, { id: 'preset IronSoul', options: { preset: 'IronSoul' } }];
  for (const [id, v] of Object.entries(doc.variants)) if (!out.some((x) => x.id === id)) out.push({ id, options: v.options || {} });
  return out;
}

// ------------------------------------------------------------------------------------------------
// runners
// ------------------------------------------------------------------------------------------------
async function fuseRun(rom, { preset, query, seed, engine, trace, debugSkipChecksum }) {
  const fh = require('./fuse-headless.js');
  const t0 = Date.now();
  try {
    const r = await fh.generate({ rom, preset, query: query || '', seed, engine, trace, debugSkipChecksum });
    return { ok: true, rom: r.rom, log: r.log, ms: Date.now() - t0 };
  } catch (e) {
    const rep = e.report || {};
    return { ok: false, code: e.code, error: rep.error ? `${rep.error.name}: ${rep.error.message}` : e.message, log: rep, ms: Date.now() - t0 };
  }
}

function fuseEntry(id, kind, seed, input, run, { fullRanges, keepSpoiler }) {
  const lines = (run.log && run.log.generationConsole) || [];
  const e = { id, kind, seed, engine: run.log && run.log.engine, ok: run.ok, ms: run.ms };
  if (run.log && run.log.query !== undefined) e.query = run.log.effectiveQuery || run.log.query;
  e.effectiveSeed = run.log ? run.log.effectiveSeed : null;
  if (run.log && run.log.warnings && run.log.warnings.length) e.warnings = run.log.warnings;
  if (!run.ok) { e.error = run.error; e.errorCode = run.code; e.lastStage = run.log && run.log.lastStage; }
  else {
    e.filename = run.log.output && run.log.output.filename;
    e.output = { size: run.rom.length, crc32: crc32(run.rom).toString(16).padStart(8, '0'), sha1: sha1(run.rom) };
    e.changed = describeRanges(changedRanges(input, run.rom), run.rom, { full: fullRanges });
  }
  e.spoiler = { lines: lines.length, sha1: sha1(Buffer.from(lines.join('\n'))) };
  if (keepSpoiler) e.spoiler.log = lines;
  const placed = lines.filter((l) => /^placed item: /.test(l));
  e.spoiler.placedItems = placed.length;
  e.spoiler.placementSha1 = sha1(Buffer.from(placed.join('\n')));
  const pairs = lines.find((l) => /^Number of door pairs: /.test(l)); if (pairs) e.spoiler.doorPairs = Number(pairs.split(': ')[1]);
  e.spoiler.enemyChanges = lines.filter((l) => /^changed \d+ to \d+$/.test(l)).length;
  if (run.log && run.log.trace) e.trace = [...new Set(run.log.trace.map((t) => t.stage))];
  return e;
}

/** Run one Fuse configuration over a list of seeds (direct always; ui per crosscheck policy). */
async function fuseConfigSeries(rom, cfg, seeds, opt, onOutput) {
  const out = [];
  for (let k = 0; k < seeds.length; k++) {
    const seed = seeds[k];
    const base = { preset: cfg.preset, query: cfg.query, seed, debugSkipChecksum: opt.debugSkipChecksum };
    const trace = k < opt.traceSeeds;
    const d = await fuseRun(rom, { ...base, engine: 'direct', trace });
    const entry = fuseEntry(cfg.id, cfg.kind, seed, fuseInput(rom), d, { fullRanges: (k === 0 && (cfg.kind === 'preset' || opt.optionRanges)) || opt.rangesAll, keepSpoiler: opt.spoilersAll || k === 0 || cfg.kind === 'preset' });
    const doUi = opt.crosscheck === 'all' || (opt.crosscheck === 'first' && k === 0);
    if (doUi) {
      const u = await fuseRun(rom, { ...base, engine: 'ui', trace: false });
      const ul = (u.log && u.log.generationConsole) || [];
      entry.crosscheck = {
        uiOk: u.ok, uiSha1: u.ok ? sha1(u.rom) : null, uiError: u.ok ? undefined : u.error,
        sameRom: d.ok && u.ok ? sha1(d.rom) === sha1(u.rom) : null,
        sameLog: sha1(Buffer.from(ul.join('\n'))) === entry.spoiler.sha1,
        sameError: !d.ok && !u.ok ? d.error === u.error : null,
      };
    }
    if (onOutput && d.ok) await onOutput(seed, k, d.rom, entry);
    out.push(entry);
    if (opt.verbose) console.error(`  ${cfg.id} seed ${seed}: ${entry.ok ? 'OK ' + entry.output.sha1.slice(0, 12) + ' changed ' + entry.changed.changedBytes : 'FAIL ' + entry.error}${entry.crosscheck ? ' ui:' + (entry.crosscheck.sameRom === true ? 'same' : JSON.stringify(entry.crosscheck)) : ''} (${entry.ms} ms)`);
  }
  return out;
}
let fuseInputCache = null;
function fuseInput(rom) { if (!fuseInputCache || fuseInputCache.src !== rom) fuseInputCache = { src: rom, norm: require('./fuse-headless.js').normalizeRom(rom) }; return fuseInputCache.norm; }

function qolEntry(id, input, res, extra = {}) {
  const e = { id, ...extra };
  e.output = { size: res.bytes.length, crc32: crc32(res.bytes).toString(16).padStart(8, '0'), sha1: sha1(res.bytes) };
  e.changed = describeRanges(changedRanges(input, res.bytes), res.bytes);
  if (res.trace) {
    e.features = res.trace.featureDiffs.map((f) => ({ feature: f.feature, ranges: f.ranges.map(([s, t]) => [gba(s), t - s, sha1(res.bytes.subarray(s, t)).slice(0, 12)]) }));
    e.allocs = res.trace.allocs.map((a) => ({ feature: a.feature, region: a.region, start: hex8(a.start), end: hex8(a.end) }));
  }
  return e;
}

// ------------------------------------------------------------------------------------------------
// output helpers
// ------------------------------------------------------------------------------------------------
function compactJSON(v, ind = '') {
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object' || (Array.isArray(x) && x.every((y) => y === null || typeof y !== 'object')))) return JSON.stringify(v);
    return '[\n' + v.map((x) => ind + ' ' + compactJSON(x, ind + ' ')).join(',\n') + '\n' + ind + ']';
  }
  if (v && typeof v === 'object') {
    const ks = Object.keys(v).filter((k) => v[k] !== undefined);
    if (!ks.length) return '{}';
    return '{\n' + ks.map((k) => ind + ' ' + JSON.stringify(k) + ': ' + compactJSON(v[k], ind + ' ')).join(',\n') + '\n' + ind + '}';
  }
  return JSON.stringify(v);
}
function writeJSON(dir, name, obj) { fs.mkdirSync(dir, { recursive: true }); const p = path.join(dir, name); fs.writeFileSync(p, compactJSON(obj) + '\n'); return p; }

/** Compare one stored golden entry against a new output (used by --verify and by the combined UI's tests). */
function compareWithGolden(entry, outBytes, spoilerLines) {
  const diffs = [];
  if (entry.ok === false) { if (outBytes) diffs.push('golden run failed but a ROM was produced'); return diffs; }
  if (!outBytes) { diffs.push('no output'); return diffs; }
  const s = sha1(outBytes);
  if (entry.output && s !== entry.output.sha1) diffs.push(`output sha1 ${s} != ${entry.output.sha1}`);
  if (spoilerLines && entry.spoiler && sha1(Buffer.from(spoilerLines.join('\n'))) !== entry.spoiler.sha1) diffs.push('spoiler log differs');
  return diffs;
}

function isInside(child, parent) { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); }

// ------------------------------------------------------------------------------------------------
// main
// ------------------------------------------------------------------------------------------------
function parseArgs(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { (f._ = f._ || []).push(a); continue; }
    const k = a.slice(2);
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) f[k] = argv[++i]; else f[k] = true;
  }
  return f;
}

async function main(argv) {
  const f = parseArgs(argv);
  if (f.help || f.h) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 50).join('\n')); return 0; }
  const debugWorld = !!f['debug-synthetic-world'];
  const romPath = f.rom && f.rom !== true ? f.rom : process.env.AOS_ROM;
  if (!debugWorld && !romPath) {
    console.error('golden-run: no ROM given. Supply YOUR OWN legally dumped "Castlevania: Aria of Sorrow (USA)" ROM locally:\n' +
      '  node tools/re/golden-run.js --rom C:\\path\\to\\your\\dump.gba      (or set AOS_ROM)\n' +
      'Nothing is downloaded; the ROM is only read. Expected CRC32 35536183 and Fuse checksum 0x8EC1D811.\n' +
      '(--debug-synthetic-world runs a smoke test on a synthetic buffer instead; it is not ground truth.)');
    return 2;
  }
  const quick = !!f.quick;
  const verify = !!f.verify;
  const outDir = path.resolve(f.out && f.out !== true ? f.out : (debugWorld ? DEFAULT_DEBUG_OUT : DEFAULT_GOLDEN));
  if (debugWorld && isInside(outDir, DEFAULT_GOLDEN)) { console.error('golden-run: refusing to write [DEBUG-SYNTH-WORLD] results into docs/re/golden'); return 2; }
  const workDir = path.resolve(f.work && f.work !== true ? f.work : path.join(require('os').tmpdir(), 'aos-golden-work'));
  if (isInside(workDir, DOCS_RE)) { console.error('golden-run: --work must not be inside docs/re (it may hold ROM-derived trace data)'); return 2; }
  const steps = new Set(String(f.steps && f.steps !== true ? f.steps : (verify ? 'presets,options,qol' : 'identity,facts,presets,options,romwrites,qol')).split(','));
  steps.add('identity');
  const seeds = f['seed-list'] ? String(f['seed-list']).split(',').map(Number) : DEFAULT_SEEDS.slice(0, f.seeds ? Number(f.seeds) : (quick ? 3 : 20));
  const optionSeeds = DEFAULT_OPTION_SEEDS.slice(0, f['option-seeds'] ? Number(f['option-seeds']) : (quick ? 1 : 3));
  const opt = {
    crosscheck: f.crosscheck || (quick ? 'first' : 'all'), traceSeeds: f['trace-seeds'] !== undefined ? Number(f['trace-seeds']) : 1,
    spoilersAll: f.spoilers === 'all', rangesAll: !!f['ranges-all'], optionRanges: !!f['option-ranges'], debugSkipChecksum: debugWorld ? true : undefined, verbose: !f.quiet,
  };
  const qolFuseSeeds = f['qol-fuse-seeds'] !== undefined ? Number(f['qol-fuse-seeds']) : (quick ? 1 : 5);
  let presets = f.presets && f.presets !== true ? String(f.presets).split(',') : SOUL_PRESETS.slice();
  if (f['all-presets']) presets = optionConfigs().presetOrder;

  // ---- input
  let rom; let romKind;
  if (debugWorld) {
    const w = require('./golden-synth-world.js').buildSyntheticWorld({ seed: Number(f['world-seed'] || 1) });
    rom = w.rom; romKind = 'DEBUG-SYNTH-WORLD';
    console.error('[DEBUG-SYNTH-WORLD] synthetic structure-sane buffer (tools/re/golden-synth-world.js); results are NOT ground truth. layout: ' + JSON.stringify(w.layout));
  } else { rom = new Uint8Array(fs.readFileSync(romPath)); romKind = 'user-supplied ROM'; }
  const meta = {
    tool: 'tools/re/golden-run.js', gap: 'G1', romKind, groundTruth: !debugWorld,
    generatedAt: new Date().toISOString(), node: process.version, argv: argv.filter((a, i) => argv[i - 1] !== '--rom'),
    bundles: { fuse: { sha256: sha256File(FUSE_BUNDLE), pageVersion: require('./fuse-headless.js').pageVersion() }, qol: { sha256: sha256File(QOL_BUNDLE) } },
    seeds, optionSeeds, presets, crosscheck: opt.crosscheck,
  };
  const files = []; const status = {}; let failures = 0; const t0 = Date.now();

  // ---- 1 identity
  const id = romIdentity(rom);
  console.error(`identity: size ${id.size} crc32 ${id.crc32} (${id.crc32Ok ? 'OK' : 'expected 35536183'}) fuse ${id.fuseChecksumHex} (${id.fuseChecksumOk ? 'OK' : 'expected 0x8EC1D811'}) sha1 ${id.sha1}`);
  if (!id.bothOk && !debugWorld) {
    console.error('golden-run: ROM identity mismatch - this is not the clean USA dump both tools expect. Nothing was run.');
    if (id.crc32Ok !== id.fuseChecksumOk) console.error('NOTE: exactly one of the two checks passed - please report this (it would contradict the assumed equivalence of CRC32 35536183 and Fuse checksum 0x8EC1D811).');
    return 3;
  }
  if (verify) return verifyAgainstGolden(rom, f, steps, opt);
  if (steps.has('identity')) {
    files.push(writeJSON(outDir, 'rom-identity.json', { meta, identity: id, conclusion: debugWorld ? 'synthetic input: identity checks expected to fail' : (id.bothOk ? 'VERIFIED: a dump with CRC32 35536183 has Fuse SimpleChecksum 0x8EC1D811 (both tools accept the same dump)' : 'mismatch') }));
    status.identity = 'done';
  }
  // ---- 2 facts
  if (steps.has('facts')) {
    const facts = romFacts(rom);
    files.push(writeJSON(outDir, 'rom-facts.json', { meta, facts }));
    status.facts = 'done';
    console.error('facts: ' + JSON.stringify({ itemLocations: facts.itemLocations, graph: facts.enemyRandoGraph && { rooms: facts.enemyRandoGraph.roomsVisited, enemies: facts.enemyRandoGraph.enemyEntities } }));
  }
  // ---- 3 presets (+ QoL on Fuse outputs, kept in memory only)
  const qolOnFuse = [];
  if (steps.has('presets')) {
    const res = [];
    for (const p of presets) {
      console.error(`preset ${p}: ${seeds.length} seeds`);
      const series = await fuseConfigSeries(rom, { id: 'preset:' + p, kind: 'preset', preset: p }, seeds, opt, steps.has('qol') && QOL_ON_FUSE[p] ? async (seed, k, outRom, entry) => {
        if (k >= qolFuseSeeds) return;
        qolOnFuse.push(await qolOnFuseOutput(p, seed, rom, outRom, entry, debugWorld));
      } : null);
      for (const e of series) { if (!e.ok || (e.crosscheck && e.crosscheck.sameRom === false)) failures++; }
      res.push({ preset: p, runs: series });
    }
    files.push(writeJSON(outDir, 'fuse-presets.json', { meta, note: 'one entry per (preset, seed); engine direct, cross-checked against engine ui (unmodified bundle); spoiler.log = Fuse console log (its only placement record)', results: res }));
    status.presets = `done (${res.reduce((t, r) => t + r.runs.filter((x) => x.ok).length, 0)}/${res.reduce((t, r) => t + r.runs.length, 0)} ok)`;
  }
  // ---- 4 every single option value
  if (steps.has('options')) {
    const { configs } = optionConfigs();
    const sel = f['option-filter'] ? configs.filter((c) => new RegExp(f['option-filter']).test(c.id)) : configs;
    const res = [];
    console.error(`options: ${sel.length} configs x ${optionSeeds.length} seeds`);
    for (const c of sel) {
      const series = await fuseConfigSeries(rom, { ...c, kind: c.id === 'default' ? 'default' : 'option' }, optionSeeds, { ...opt, crosscheck: opt.crosscheck === 'none' ? 'none' : 'first', traceSeeds: Math.min(opt.traceSeeds, 1) });
      for (const e of series) { if (!e.ok || (e.crosscheck && e.crosscheck.sameRom === false)) failures++; }
      res.push({ config: c.id, query: c.query, runs: series });
    }
    files.push(writeJSON(outDir, 'fuse-options.json', { meta, note: 'default + every non-default value of every option alone (docs/re/fuse-settings.json)', results: res }));
    status.options = `done (${res.reduce((t, r) => t + r.runs.filter((x) => x.ok).length, 0)}/${res.reduce((t, r) => t + r.runs.length, 0)} ok)`;
  }
  // ---- 5 ROM write tracer + sweep, rom-usage rebuild
  if (steps.has('romwrites')) {
    fs.mkdirSync(workDir, { recursive: true });
    const romFile = debugWorld ? path.join(workDir, 'debug-synth-world.bin') : path.resolve(romPath);
    if (debugWorld) fs.writeFileSync(romFile, rom);
    const runs = [];
    for (const p of presets) {
      const j = path.join(workDir, `romwrites-${p}.json`);
      const r = spawnSync(NODE, [path.join(__dirname, 'fuse-rom-writes.js'), 'run', '--preset', p, '--rom', romFile, '--json', j], { encoding: 'utf8', maxBuffer: 1 << 26 });
      const sum = fs.existsSync(j) ? JSON.parse(fs.readFileSync(j, 'utf8')) : null;
      runs.push({ preset: p, exit: r.status, stdout: (r.stdout || '').trim(), fatal: sum && sum.fatal, stmtErrors: sum ? sum.zstErrors : null, bytesWritten: sum && sum.nBytesWritten, patches: sum && sum.patches.length,
        ranges: sum ? sum.ranges.map((x) => [x.start, x.len, x.labels.join(' | ')]) : null });
      if (!sum || sum.fatal || sum.zstErrors.length) failures++;
    }
    let sweep = null;
    if (!f['skip-sweep']) {
      const sweepDir = path.join(workDir, 'sweep');
      fs.rmSync(sweepDir, { recursive: true, force: true });
      const args = [path.join(__dirname, 'fuse-rom-writes.js'), 'sweep', '--rom', romFile, '--out', sweepDir, '--no-bytes'];
      if (f['sweep-filter']) args.push('--filter', f['sweep-filter']);
      console.error('romwrites: sweep (about 10 s per config) ...');
      const r = spawnSync(NODE, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
      const index = fs.existsSync(path.join(sweepDir, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(sweepDir, 'index.json'), 'utf8')) : [];
      const rows = index.filter((x) => x.fill === 'A').map((x) => {
        const j = JSON.parse(fs.readFileSync(path.join(sweepDir, x.file), 'utf8'));
        const perLabel = {}; for (const rr of j.ranges) { const k = rr.labels.join(' | '); perLabel[k] = (perLabel[k] || 0) + rr.len; }
        return { id: x.id, fatal: x.fatal, stmtErrors: j.zstErrors.map((e) => `${e.stmt}@L${e.line}: ${e.error}`), bytesWritten: j.nBytesWritten, nRanges: j.ranges.length,
          rangesSha1: sha1(Buffer.from(JSON.stringify(j.ranges.map((rr) => [rr.start, rr.len, rr.labels])))), bytesPerLabel: perLabel };
      });
      for (const x of rows) if (x.fatal || x.stmtErrors.length) failures++;
      const usageOut = path.join(outDir, 'fuse-rom-usage.real.json');
      const b = spawnSync(NODE, [path.join(__dirname, 'fuse-rom-usage-build.js'), sweepDir, usageOut], { encoding: 'utf8' });
      if (fs.existsSync(usageOut)) {
        const u = JSON.parse(fs.readFileSync(usageOut, 'utf8'));
        u.meta.caveats = [`${debugWorld ? '[DEBUG-SYNTH-WORLD] synthetic structure-sane buffer - NOT ground truth' : 'Single real ROM (CRC32 35536183, Fuse checksum 0x8EC1D811)'}: generated by tools/re/golden-run.js (Gap G1); sweep traced with fuse-rom-writes.js --rom (fills A and B are the same run, so every observed address is listed).`].concat(u.meta.caveats.filter((c) => !/^Synthetic ROMs only/.test(c)));
        u.meta.generatedBy = 'node tools/re/golden-run.js --rom <dump> --steps romwrites  (fuse-rom-writes.js sweep --rom --no-bytes + fuse-rom-usage-build.js)';
        fs.writeFileSync(usageOut, JSON.stringify(u, null, 1)); files.push(usageOut);
        if (f['update-rom-usage'] && !debugWorld) { fs.copyFileSync(usageOut, path.join(DOCS_RE, 'fuse-rom-usage.json')); console.error('updated docs/re/fuse-rom-usage.json'); }
      }
      sweep = { exit: r.status, configs: rows.length, unmatchedLabelsStderr: (b.stderr || '').trim().slice(0, 4000), rows };
    }
    files.push(writeJSON(outDir, 'fuse-rom-writes.json', { meta, note: 'fuse-rom-writes.js traces on this ROM: per-preset write ranges (address, length, attribution label; no bytes) and a per-config sweep digest', presetRuns: runs, sweep }));
    status.romwrites = 'done';
  }
  // ---- 6 QoL
  if (steps.has('qol')) {
    const q = require('./qol-headless.js');
    const qopt = debugWorld ? { debugSynthNameTables: true } : {};
    const input = debugWorld ? q.debugSynthNameTables(rom) : rom;
    const vanilla = [];
    for (const v of qolVariants()) {
      try {
        const res = q.patchTraced(rom, { ...v.options, ...qopt });
        const e = qolEntry(v.id, res.input, res, { options: v.options });
        if (/^preset /.test(v.id)) {
          const ui = await q.patchViaUI(input, { ...v.options });
          e.crosscheckUi = { sha1: sha1(ui.bytes), same: sha1(ui.bytes) === e.output.sha1, appUrl: ui.url };
          if (!e.crosscheckUi.same) failures++;
        }
        vanilla.push(e);
      } catch (err) { vanilla.push({ id: v.id, options: v.options, error: String(err && err.message || err) }); failures++; }
    }
    const resolved = qolOnFuse;
    for (const r of resolved) if (r.error) failures++;
    files.push(writeJSON(outDir, 'qol.json', { meta, note: 'CopperSoul QoL patcher (qol-headless.js direct mode, traced) on the vanilla ROM and on Fuse outputs; ranges are [gbaStart, len, sha1-12 of the new bytes]', vanilla, onFuse: resolved }));
    q.closeEnv();
    status.qol = `done (${vanilla.filter((x) => !x.error).length}/${vanilla.length} vanilla variants, ${resolved.filter((x) => !x.error).length}/${resolved.length} on Fuse outputs)`;
  }
  meta.durationMs = Date.now() - t0;
  writeJSON(outDir, 'manifest.json', { meta, status: failures ? `completed with ${failures} failure(s)` : 'completed', steps: status, identity: { crc32: id.crc32, fuseChecksumHex: id.fuseChecksumHex, sha1: id.sha1, bothOk: id.bothOk }, files: files.map((p) => path.relative(ROOT, p).replace(/\\/g, '/')) });
  console.error(`golden-run: ${failures ? failures + ' failure(s)' : 'all ok'}; wrote ${files.length + 1} files to ${path.relative(ROOT, outDir) || outDir} in ${Math.round(meta.durationMs / 1000)} s`);
  return failures ? 1 : 0;
}

/** QoL on one Fuse output: QoL(Fuse(rom)), overlap with Fuse's changes, and the reverse order Fuse(QoL(rom)). */
async function qolOnFuseOutput(fusePreset, seed, vanillaRom, fuseOut, fuseEntryRec, debugWorld) {
  const q = require('./qol-headless.js');
  const qp = QOL_ON_FUSE[fusePreset];
  const rec = { fusePreset, seed, qolPreset: qp, fuseSha1: fuseEntryRec.output.sha1 };
  try {
    const opts = { preset: qp, ...(debugWorld ? { debugSynthNameTables: true } : {}) };
    const res = q.patchTraced(fuseOut, opts);
    const fuseIn = res.input; // == fuseOut, or its [DEBUG-SYNTH] name-table copy
    Object.assign(rec, qolEntry(`QoL ${qp} on Fuse ${fusePreset} seed ${seed}`, fuseIn, res));
    // overlap: bytes Fuse changed (vs vanilla) that QoL changed again
    const fuseCh = changedRanges(fuseInput(vanillaRom), fuseOut); const qolCh = changedRanges(fuseIn, res.bytes);
    const mark = new Uint8Array(fuseOut.length); for (const [s, e] of fuseCh) mark.fill(1, s, e);
    const overlap = []; for (const [s, e] of qolCh) { let a = -1; for (let i = s; i <= e; i++) { const m = i < e && mark[i]; if (m && a < 0) a = i; if (!m && a >= 0) { overlap.push([gba(a), i - a]); a = -1; } } }
    rec.overlapWithFuseChanges = overlap;
    // reverse order: Fuse on the QoL-patched vanilla ROM (the site would warn "CHECKSUM MISMATCH" and still allow it)
    const qv = q.patch(vanillaRom, opts);
    const fh = require('./fuse-headless.js');
    try {
      const r2 = await fh.generate({ rom: qv, preset: fusePreset, seed, engine: 'direct', debugSkipChecksum: true });
      const d = changedRanges(res.bytes, r2.rom);
      rec.reverseOrder = { note: 'Fuse(QoL(vanilla)) with the checksum override vs QoL(Fuse(vanilla))', sha1: sha1(r2.rom), identical: d.length === 0, differingRanges: d.slice(0, 200).map(([s, e]) => [gba(s), e - s]), nDifferingRanges: d.length,
        sameSpoiler: sha1(Buffer.from(r2.log.generationConsole.join('\n'))) === fuseEntryRec.spoiler.sha1 };
    } catch (e) { rec.reverseOrder = { error: e.code + ': ' + e.message }; }
  } catch (e) { rec.error = String(e && e.message || e); }
  return rec;
}

async function verifyAgainstGolden(rom, f, steps, opt) {
  const dir = path.resolve(f.golden && f.golden !== true ? f.golden : DEFAULT_GOLDEN);
  let diffs = 0; let checked = 0;
  const load = (n) => { const p = path.join(dir, n); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; };
  const check = async (cfg, entry) => {
    const run = await fuseRun(rom, { preset: cfg.preset, query: cfg.query, seed: entry.seed, engine: 'direct', debugSkipChecksum: opt.debugSkipChecksum });
    const d = compareWithGolden(entry, run.ok ? run.rom : null, run.log && run.log.generationConsole);
    checked++; if (d.length) { diffs++; console.error(`DIFF ${cfg.id} seed ${entry.seed}: ${d.join('; ')}`); }
  };
  const gp = steps.has('presets') && load('fuse-presets.json');
  if (gp) for (const r of gp.results) for (const e of r.runs) await check({ id: 'preset:' + r.preset, preset: r.preset }, e);
  const go = steps.has('options') && load('fuse-options.json');
  if (go) for (const r of go.results) for (const e of r.runs) await check({ id: r.config, query: r.query }, e);
  const gq = steps.has('qol') && load('qol.json');
  if (gq) {
    const q = require('./qol-headless.js');
    const extra = opt.debugSkipChecksum ? { debugSynthNameTables: true } : {}; // [DEBUG-SYNTH-WORLD] runs used synthetic name tables
    for (const e of gq.vanilla) { if (e.error) continue; const out = q.patch(rom, { ...e.options, ...extra }); checked++; if (sha1(out) !== e.output.sha1) { diffs++; console.error(`DIFF QoL ${e.id}`); } }
    q.closeEnv();
  }
  console.error(`verify: ${checked} runs compared, ${diffs} difference(s)`);
  return diffs ? 1 : 0;
}

module.exports = { romIdentity, romFacts, crc32, changedRanges, describeRanges, compareWithGolden, optionConfigs, qolVariants, EXPECTED, SOUL_PRESETS, DEFAULT_SEEDS };

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e && e.stack || e); process.exit(1); });
}
