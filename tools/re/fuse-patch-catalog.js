#!/usr/bin/env node
'use strict';
/*
 * fuse-patch-catalog.js - turn the output of `fuse-rom-writes.js sweep` into a per-label catalogue of
 * ROM writes (which Zt statement / tweak class wrote which bytes, under which option values), decide
 * fixed vs data-dependent addresses (synthetic fill A vs fill B), and produce Thumb disassembly
 * listings of every assembled patch (Wu) block.
 *
 * Usage:
 *   node tools/re/fuse-patch-catalog.js <sweepDir> --json catalog.json [--listing listing.txt] [--report]
 */
const fs = require('fs');
const path = require('path');
const { disasm, format } = require('./thumb-disasm');

const hex = (v, w = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(w, '0');
const parseHex = (s) => parseInt(s, 16);

function loadSweep(dir) {
  const runs = new Map(); // id -> {A, B}
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!runs.has(j.id)) runs.set(j.id, {});
    runs.get(j.id)[j.fill] = j;
  }
  return runs;
}

/** label -> Map(offset -> value) for one run */
function bytesByLabel(run) {
  const m = new Map();
  for (const r of run.ranges) {
    const key = r.labels.join(' | ');
    if (!m.has(key)) m.set(key, new Map());
    const mm = m.get(key);
    const s = parseHex(r.start) - 0x08000000;
    const bytes = r.bytes ? Buffer.from(r.bytes, 'hex') : null;
    for (let i = 0; i < r.len; i++) mm.set(s + i, bytes ? bytes[i] : -1);
  }
  return m;
}

function toRanges(offsets) {
  const o = [...offsets].sort((a, b) => a - b);
  const out = [];
  for (const x of o) {
    const last = out[out.length - 1];
    if (last && x === last[1]) last[1]++; else out.push([x, x + 1]);
  }
  return out;
}

function catalog(dir) {
  const runs = loadSweep(dir);
  const def = runs.get('default');
  if (!def || !def.A) throw new Error('sweep has no default.A run');
  const labels = new Map(); // label -> info
  const perRunLabels = new Map();
  for (const [id, fills] of runs) {
    const bl = {};
    for (const fill of Object.keys(fills)) bl[fill] = bytesByLabel(fills[fill]);
    perRunLabels.set(id, bl);
    if (!bl.A) continue;
    for (const [lab, mm] of bl.A) {
      if (!labels.has(lab)) labels.set(lab, { label: lab, configs: [], offsets: new Set(), stable: new Set(), unstable: new Set(), fixedChecks: 0, fixedMismatch: [], contentMismatch: [], patches: new Map(), sample: new Map() });
      const L = labels.get(lab);
      L.configs.push(id);
      for (const [o, v] of mm) { L.offsets.add(o); if (!L.sample.has(o)) L.sample.set(o, v); }
      const mb = bl.B && bl.B.get(lab);
      if (mb) {
        for (const o of mm.keys()) (mb.has(o) ? L.stable : L.unstable).add(o);
        L.fixedChecks++;
        const a = [...mm.keys()].sort((x, y) => x - y).join(','), b = [...mb.keys()].sort((x, y) => x - y).join(',');
        if (a !== b) L.fixedMismatch.push(id);
        else { let diff = 0; for (const [o, v] of mm) if (mb.get(o) !== v) diff++; if (diff) L.contentMismatch.push(`${id}:${diff}`); }
      }
      for (const p of fills.A.patches) if (p.label === lab) L.patches.set(`${p.org}+${p.len}`, { org: parseHex(p.org), len: p.len });
    }
  }
  // option attribution vs default (fill A)
  const defLabels = new Set(perRunLabels.get('default').A.keys());
  const attribution = [];
  for (const [id, bl] of perRunLabels) {
    if (id === 'default' || !bl.A) continue;
    const cur = new Set(bl.A.keys());
    const added = [...cur].filter((l) => !defLabels.has(l));
    const removed = [...defLabels].filter((l) => !cur.has(l));
    const changed = [];
    for (const l of cur) {
      if (!defLabels.has(l)) continue;
      const a = bl.A.get(l), d = perRunLabels.get('default').A.get(l);
      let n = 0; const extra = [];
      for (const [o, v] of a) { if (!d.has(o)) extra.push(o); else if (d.get(o) !== v) n++; }
      let missing = 0; for (const o of d.keys()) if (!a.has(o)) missing++;
      if (n || extra.length || missing) changed.push({ label: l, bytesChanged: n, extraBytes: extra.length, missingBytes: missing, extraRanges: toRanges(extra).slice(0, 8).map(([s, e]) => `${hex(0x08000000 + s)}..${hex(0x08000000 + e)}`) });
    }
    const errs = (runs.get(id).A.zstErrors || []).map((e) => `${e.stmt}@L${e.line}: ${e.error}`);
    attribution.push({ id, added, removed, changed, errors: errs });
  }
  const out = [];
  for (const L of labels.values()) {
    const ranges = toRanges(L.offsets).map(([s, e]) => ({ start: hex(0x08000000 + s), end: hex(0x08000000 + e), len: e - s }));
    out.push({
      label: L.label,
      nConfigs: L.configs.length,
      inDefault: defLabels.has(L.label),
      configs: L.configs.length > 12 ? L.configs.slice(0, 12).concat([`... (${L.configs.length} total)`]) : L.configs,
      addressKind: L.fixedChecks === 0 ? 'unknown' : (L.fixedMismatch.length ? 'data-dependent' : 'fixed'),
      fixedMismatch: L.fixedMismatch.slice(0, 10),
      contentDependsOnRom: L.contentMismatch.length > 0,
      contentMismatch: L.contentMismatch.slice(0, 10),
      nBytes: L.offsets.size,
      ranges,
      // offsets written under BOTH synthetic fills (same config) = address independent of ROM content
      stableRanges: toRanges([...L.stable].filter((o) => !L.unstable.has(o))).map(([s, e]) => ({ start: hex(0x08000000 + s), end: hex(0x08000000 + e), len: e - s })),
      unstableBytes: L.unstable.size,
      patches: [...L.patches.values()].sort((a, b) => a.org - b.org).map((p) => ({ org: hex(p.org), len: p.len })),
    });
  }
  out.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  return { labels: out, attribution, sampleBytes: labels, runs };
}

function listing(cat) {
  const L = [];
  for (const [lab, info] of cat.sampleBytes) {
    if (!info.patches.size) continue;
    L.push(`\n######## ${lab}`);
    for (const p of [...info.patches.values()].sort((a, b) => a.org - b.org)) {
      const base = p.org & 0x1FFFFFF;
      const bytes = new Uint8Array(p.len);
      let ok = true;
      for (let i = 0; i < p.len; i++) { const v = info.sample.get(base + i); if (v === undefined || v < 0) { ok = false; break; } bytes[i] = v; }
      L.push(`-- Wu patch @ ${hex(0x08000000 + base)} len ${p.len}${ok ? '' : ' (bytes unavailable)'}`);
      if (ok) L.push(format(disasm(bytes, 0x08000000 + base)));
    }
  }
  return L.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dir = args[0];
  const opt = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const cat = catalog(dir);
  if (opt('json')) fs.writeFileSync(opt('json'), JSON.stringify({ labels: cat.labels, attribution: cat.attribution }, null, 1));
  if (opt('listing')) fs.writeFileSync(opt('listing'), listing(cat));
  if (args.includes('--report')) {
    for (const l of cat.labels) console.log(`${l.inDefault ? 'D' : ' '} ${String(l.nConfigs).padStart(3)} ${l.addressKind.padEnd(14)} ${String(l.nBytes).padStart(6)}B ${l.label} :: ${l.ranges.slice(0, 4).map((r) => r.start + '+' + r.len).join(' ')}${l.ranges.length > 4 ? ' ...(' + l.ranges.length + ')' : ''}`);
  }
}

module.exports = { catalog, listing, loadSweep };
