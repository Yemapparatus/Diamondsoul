#!/usr/bin/env node
// extract-fuse-relink-data.mjs - deterministic extractor of the data Fuse's relinker (ReplaceLink) needs.
//
// Reads the ORIGINAL Fuse bundle research/fuse/aosrando-opt-bundle.js (beta page version 20260913, sha256 asserted)
// and writes
//   vendor/fuse/relink-data/relink-data.json   the two hand-curated address lists, verbatim:
//       blSites      = webpack module 24 (Qn().jD -> ReplaceLink$GameConfig.st): Thumb BL pairs to re-encode
//       pointerSites = webpack module 25 (Qn().lD -> ReplaceLink$GameConfig.tt): 32-bit ROM pointers to rewrite
//     (modules 23/24 in page version 20260531; the lists themselves are byte-identical in both versions)
//     plus the GameConfig constants found in module 3 (code start / data start / data end / ARM branch sites),
//     recorded for traceability (src/engines/fuse/relink keeps its own named constants and a test compares them).
//   vendor/fuse/relink-data/manifest.json      sha256 / size / entry counts
// The lists are Fuse's data (fusecv), so they live in vendor/ only (docs/PUBLIC-RELEASE.md).
//
// Usage: node tools/extract-fuse-relink-data.mjs [--check]   (--check: compare with the files on disk, write nothing)

import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const acorn = require('acorn');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = path.join(ROOT, 'research', 'fuse', 'aosrando-opt-bundle.js');
const BUNDLE_SHA256 = '91937f9711b60d2c1a1d1ff901e20f6f4c89c5b16391c5b7a2283ffd7fbb51bf';
const BL_MODULE = 24;
const POINTER_MODULE = 25;
const OUT = path.join(ROOT, 'vendor', 'fuse', 'relink-data');
const CHECK = process.argv.includes('--check');

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function fail(msg) { throw new Error('extract-fuse-relink-data: ' + msg); }

const bundleBytes = fs.readFileSync(BUNDLE);
if (sha256(bundleBytes) !== BUNDLE_SHA256) fail(`bundle sha256 mismatch (${sha256(bundleBytes)})`);
// latin1 keeps one JS char per byte; the two list modules are pure ASCII either way.
const src = bundleBytes.toString('latin1');
const ast = acorn.parse(src, { ecmaVersion: 2020, allowReturnOutsideFunction: true });

// !function(modules){...}([ m0, m1, ... ])  (same shape tools/split-webpack.js relies on)
const call = ast.body[0].expression.argument || ast.body[0].expression;
const modules = call.arguments[0].elements;
if (!Array.isArray(modules) || modules.length <= POINTER_MODULE) fail('webpack module array not found');

/** Module of the form function(n,t,e){"use strict";e.r(t),t.default="..."}: return the string literal. */
function stringModule(i) {
  const fn = modules[i];
  if (!fn || fn.type !== 'FunctionExpression') fail(`module ${i} is not a function`);
  const stmts = fn.body.body;
  const last = stmts[stmts.length - 1];
  const seq = last && last.type === 'ExpressionStatement' ? last.expression : null;
  const exprs = seq && seq.type === 'SequenceExpression' ? seq.expressions : seq ? [seq] : [];
  for (const ex of exprs) {
    if (ex.type === 'AssignmentExpression' && ex.left.type === 'MemberExpression' && ex.left.property.name === 'default'
      && ex.right.type === 'Literal' && typeof ex.right.value === 'string') return ex.right.value;
  }
  return fail(`module ${i} has no t.default string`);
}

const blSites = stringModule(BL_MODULE);
const pointerSites = stringModule(POINTER_MODULE);

// The page parses them like this (pretty/fuse.js 497-548): remove "\r", String.split("\n") (trailing empty
// strings dropped), Integer.parseInt(x, 16). Check that every line is a plain hex number, sorted and unique.
function parseList(text, label) {
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const out = lines.map((l) => {
    if (!/^[0-9A-F]+$/.test(l)) fail(`${label}: bad line "${l}"`);
    return parseInt(l, 16);
  });
  for (let k = 1; k < out.length; k++) if (!(out[k] > out[k - 1])) fail(`${label}: not sorted/unique at ${k}`);
  return out;
}
const bl = parseList(blSites, 'blSites');
const ptr = parseList(pointerSites, 'pointerSites');

// Module 3 wiring and GameConfig constants (pretty/fuse.js 114-115 and 497-548): m (module 25) is parsed into
// Qn().lD and v (module 24) into Qn().jD, which are the 4th (pointer sites) and 5th (BL sites) argument of
// ReplaceLink$GameConfig (Ik).
if (!new RegExp(`\\bv=e\\(${BL_MODULE}\\),m=e\\(${POINTER_MODULE}\\)`).test(src)) fail(`module 3 no longer binds v=e(${BL_MODULE}), m=e(${POINTER_MODULE})`);
const cfg = /n=S_\(J\(m\),"\\r",""\),n=this\.kD=k_\(n,"\\n"\);[\s\S]{0,1500}?this\.lD=r,n=S_\(J\(v\),"\\r",""\),n=this\.iD=k_\(n,"\\n"\)[\s\S]{0,1500}?this\.jD=r,this\.hD=new pn\(new Int32Array\(\[(\d+)\]\)\),this\.gD=new Ik\((\d+),(\d+),(\d+),this\.lD,this\.jD,this\.hD\)/.exec(src);
if (!cfg) fail('ReplaceLink$GameConfig constructor (this.gD=new Ik(...)) not found');
const gameConfig = {
  codeStart: Number(cfg[2]),
  codeEnd: Number(cfg[3]),
  dataEnd: Number(cfg[4]),
  armBranchSites: [Number(cfg[1])],
};

const hex = (n) => '0x' + n.toString(16).toUpperCase().padStart(8, '0');
const data = {
  note: 'Generated by node tools/extract-fuse-relink-data.mjs from Fuse\'s randomizer bundle. Third-party data (author: fusecv, https://aosrando.surge.sh/); see vendor/PERMISSIONS.json. Do not edit by hand.',
  source: {
    bundle: 'research/fuse/aosrando-opt-bundle.js',
    bundleSha256: BUNDLE_SHA256,
    blSitesModule: BL_MODULE,
    pointerSitesModule: POINTER_MODULE,
  },
  gameConfig: {
    codeStart: hex(gameConfig.codeStart),
    codeEnd: hex(gameConfig.codeEnd),
    dataEnd: hex(gameConfig.dataEnd),
    armBranchSites: gameConfig.armBranchSites.map(hex),
  },
  counts: { blSites: bl.length, pointerSites: ptr.length },
  blSites,
  pointerSites,
};
const dataText = JSON.stringify(data, null, 1) + '\n';
const manifest = {
  note: 'sha256 of the files in vendor/fuse/relink-data (generated by tools/extract-fuse-relink-data.mjs). Third-party data, see vendor/PERMISSIONS.json.',
  bundle: data.source.bundle,
  bundleSha256: BUNDLE_SHA256,
  files: [{ file: 'relink-data.json', bytes: Buffer.byteLength(dataText), sha256: sha256(dataText) }],
  lists: {
    blSites: { module: BL_MODULE, entries: bl.length, sha256: sha256(blSites), first: hex(bl[0]), last: hex(bl[bl.length - 1]) },
    pointerSites: { module: POINTER_MODULE, entries: ptr.length, sha256: sha256(pointerSites), first: hex(ptr[0]), last: hex(ptr[ptr.length - 1]) },
  },
};
const manifestText = JSON.stringify(manifest, null, 1) + '\n';

const outputs = [['relink-data.json', dataText], ['manifest.json', manifestText]];
if (CHECK) {
  let bad = 0;
  for (const [f, text] of outputs) {
    const p = path.join(OUT, f);
    const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (cur !== text) { console.error(`DIFFERS: ${path.relative(ROOT, p)}`); bad++; }
  }
  if (bad) process.exit(1);
  console.log('vendor/fuse/relink-data is up to date');
} else {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [f, text] of outputs) fs.writeFileSync(path.join(OUT, f), text);
  console.log(`wrote vendor/fuse/relink-data: blSites=${bl.length} pointerSites=${ptr.length} config=${JSON.stringify(data.gameConfig)}`);
}
