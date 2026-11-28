#!/usr/bin/env node
// UI skeptic: scans a build output directory (JS, CSS, HTML and source maps) for Xanthus-derived DiamondSoul material:
// the room-effect template bytes (vendor/diamond/roomEffects.json, every 32-hex-char window of its code), its private
// symbol names (rm_*), text unique to src-asm/diamond/roomEffects/*.asm and docs/re/diamond/aos-symbols.json names.
// Also reports which availability.json variant the bundle carries.
// Usage: node tools/verify/diamond/ui-public-scan.mjs <buildDir> [--expect-included]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const dir = process.argv[2];
const expectIncluded = process.argv.includes('--expect-included');
if (!dir) {
  console.error('usage: ui-public-scan.mjs <buildDir> [--expect-included]');
  process.exit(2);
}
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|map|json|txt)$/.test(e.name)) files.push(p);
  }
})(dir);
const texts = files.map((f) => [f, fs.readFileSync(f, 'utf8')]);

const tpl = JSON.parse(fs.readFileSync(path.join(REPO, 'vendor/diamond/roomEffects.json'), 'utf8'));
const needles = [];
for (const [key, t] of Object.entries(tpl.templates)) {
  const hex = String(t.hex).replace(/\{[^}]*\}/g, '|');
  for (const part of hex.split('|'))
    for (let i = 0; i + 32 <= part.length; i += 64) {
      const w = part.slice(i, i + 32);
      // skip low-entropy windows (zero padding, fill bytes): they match unrelated templates
      if (new Set(w.match(/../g)).size < 6) continue;
      needles.push([`template ${key} hex@${i}`, w]);
    }
}
for (const s of Object.keys(tpl.symbols)) if (s.length >= 8) needles.push([`symbol ${s}`, `"${s}"`]);
// distinctive lines of the asm sources (comments and labels), 24+ chars
const asmDir = path.join(REPO, 'src-asm/diamond/roomEffects');
let asmLines = 0;
for (const f of fs.readdirSync(asmDir)) {
  if (!f.endsWith('.asm')) continue;
  for (const line of fs.readFileSync(path.join(asmDir, f), 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (t.length >= 40 && asmLines < 400) {
      needles.push([`asm ${f}`, t.slice(0, 40)]);
      asmLines++;
    }
  }
}
// Xanthus's Ghidra names (aos-symbols.json) longer than 14 chars that are not obviously generic
try {
  const sym = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/re/diamond/aos-symbols.json'), 'utf8'));
  const names = new Set();
  const visit = (v) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (k === 'name' && typeof x === 'string' ? names.add(x) : visit(x));
  };
  visit(sym);
  let n = 0;
  for (const nm of names) if (nm.length >= 16 && n++ < 300) needles.push([`aos-symbols ${nm}`, nm]);
  console.log(`aos-symbols names checked: ${n}`);
} catch (e) {
  console.log('aos-symbols.json not read: ' + e.message);
}

const hits = [];
for (const [label, needle] of needles) {
  for (const [f, t] of texts) if (t.includes(needle)) hits.push(`${label} in ${path.relative(dir, f)}`);
}
const avail = texts.filter(([, t]) => t.includes('no third-party-derived DiamondSoul module is included') || t.includes('"roomEffects":"stub"') || t.includes('roomEffects:"stub"')).map(([f]) => path.relative(dir, f));
const tplHits = hits.filter((h) => h.startsWith('template'));
console.log(`files scanned: ${files.length}, needles: ${needles.length}, hits: ${hits.length} (template-byte hits ${tplHits.length})`);
console.log(`stub availability marker found in: ${avail.join(', ') || 'none'}`);
for (const h of hits.slice(0, 60)) console.log('  HIT ' + h);
if (expectIncluded) process.exit(tplHits.length ? 0 : 1);
process.exit(hits.length ? 1 : 0);
