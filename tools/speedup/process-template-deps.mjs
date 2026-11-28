#!/usr/bin/env node
// Throwaway analysis for docs/speedup/process.md (section 5.3). Read-only.
// For each DiamondSoul module: which generated layout constants (ds_layout.inc) its sources and the shared inc files
// reference, and therefore which layout.json entries a per-module source hash would have to cover. Also prints a
// per-module hash computed that way, next to today's sourceSha256 (whole layout.json text).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = fs.realpathSync.native(path.resolve(HERE, '..', '..'));
const bd = await import(pathToFileURL(path.join(REPO, 'tools', 'build-diamond.mjs')).href);
const layout = bd.readLayout();
const mods = bd.discoverModules(layout);
const base = { shift: 0 };
const consts = bd.layoutConstants(layout, base, null); // [name, expr]
const constNames = consts.map(([n]) => n);
const ASM = path.join(REPO, 'src-asm', 'diamond');
const read = (dir) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(dir);
  return out.join('\n');
};
const incText = read(path.join(ASM, 'inc'));
// identifiers built by macro concatenation in the inc files (e.g. DS_SLOT_\name) cannot be resolved statically:
const prefixUse = [...new Set([...incText.matchAll(/\b(DS_[A-Z0-9_]*?_)\\?[a-z\\]/g)].map((m) => m[1]))];
let totalRefs = 0;
console.log(`layout.json: ${constNames.length} generated constants; macro prefixes in inc: ${prefixUse.join(' ') || '(none)'}`);
console.log('module'.padEnd(22), 'refs'.padStart(5), ' own entries referenced / other modules referenced');
for (const m of mods) {
  const text = read(path.join(ASM, m.dir)) + '\n' + incText;
  const used = constNames.filter((n) => new RegExp(`\\b${n}\\b`).test(text));
  totalRefs += used.length;
  const S = m.module.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); // build-diamond's stem()
  const ownSites = new Set([...(layout.modules[m.module].sites || []), ...(layout.modules[m.module].trampolines || []), ...(layout.modules[m.module].owned || [])].map((id) => id.replace(/[^A-Za-z0-9]/g, '').toUpperCase()));
  const isOwn = (n) => new RegExp(`^DS_(SLOT|RAM|HOOK)_${S}(_|$)`).test(n) || [...ownSites].some((s) => new RegExp(`^DS_(SITE|TRAMP|OWNED)_${s}(_SIZE)?$`).test(n));
  const own = used.filter(isOwn);
  const other = used.filter((n) => !isOwn(n) && !/^DS_(LAYOUT_VERSION|RAM_SIZE|ROM_SIZE|RAM_CORE|SLOT_CORE|RAM_BOSSCTX|HOOK_ENEMYSPEED|SITE_FRAMEHOOK|SITE_INPUTSTAMP)/.test(n));
  const h = crypto.createHash('sha256').update(JSON.stringify(consts.filter(([n]) => used.includes(n)))).digest('hex').slice(0, 12);
  const tmpl = path.join(REPO, 'src', 'engines', 'diamond', 'templates', `${m.module}.json`);
  const cur = fs.existsSync(tmpl) ? JSON.parse(fs.readFileSync(tmpl, 'utf8')).sourceSha256?.slice(0, 12) : '(vendor)';
  console.log(m.module.padEnd(22), String(used.length).padStart(5), ` own ${own.length} / other ${other.length ? other.join(' ') : '-'}   layoutPart ${h}  today ${cur}`);
}
console.log(`average constants referenced per module: ${(totalRefs / mods.length).toFixed(1)} of ${constNames.length}`);
