#!/usr/bin/env node
// ds-taken.mjs - the vanilla ROM sites DiamondSoul itself takes (bookkeeping for docs/re/diamond/taken-hooks.json,
// design section 5.5), derived from the engine's allocation map src/engines/diamond/layout.json so it cannot drift.
// tools/re/diamond/hook-registry.mjs writes it as the "diamondSoul" section; run this file alone to refresh only
// that section of the checked-in JSON:
//
//   node tools/re/diamond/ds-taken.mjs            update docs/re/diamond/taken-hooks.json "diamondSoul"
//   node tools/re/diamond/ds-taken.mjs --print    print the section
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const P = (s) => (typeof s === 'number' ? s : parseInt(s, 16));
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

/** Every vanilla site, trampoline slot and intentional overwrite of layout.json, with the module that writes it. */
export function diamondTakenSites(root = ROOT) {
  const L = JSON.parse(fs.readFileSync(path.join(root, 'src/engines/diamond/layout.json'), 'utf8'));
  const by = (key, id) => Object.entries(L.modules).filter(([, m]) => (m[key] ?? []).includes(id)).map(([mid]) => mid);
  const sites = Object.entries(L.sites).map(([id, s]) => ({
    id,
    start: H(P(s.start)),
    endExclusive: H(P(s.start) + s.len),
    vanilla: s.vanilla,
    modules: by('sites', id),
    ...(s.trampoline ? { trampoline: s.trampoline } : {}),
  }));
  const trampolines = Object.entries(L.trampolines).map(([id, t]) => ({
    id,
    start: H(P(t.start)),
    endExclusive: H(P(t.start) + t.len),
    scratch: t.scratch,
    modules: by('trampolines', id),
    note: 'end of the French string block (text the USA build never selects); checked against the clean ROM before it is written',
  }));
  const overwrites = Object.entries(L.owned).map(([id, o]) => ({
    id,
    start: H(P(o.start)),
    endExclusive: H(P(o.start) + o.len),
    owner: o.owner,
    why: o.why,
    modules: by('owned', id),
  }));
  return {
    note: 'Vanilla sites DiamondSoul writes (only for the mods that are on; every site is checked against its EXPECT bytes first), generated from src/engines/diamond/layout.json by tools/re/diamond/ds-taken.mjs. The DiamondSoul ROM block itself is 0x087B0000-0x087CFFFF.',
    block: { start: H(P(L.rom.start)), endExclusive: H(P(L.rom.endExclusive)) },
    sites,
    trampolines,
    overwrites,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const section = diamondTakenSites();
  if (process.argv.includes('--print')) console.log(JSON.stringify(section, null, 1));
  else {
    const file = path.join(ROOT, 'docs/re/diamond/taken-hooks.json');
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    j.diamondSoul = section;
    fs.writeFileSync(file, JSON.stringify(j, null, 1) + '\n');
    console.log(`updated ${path.relative(ROOT, file)}: diamondSoul (${section.sites.length} sites, ${section.trampolines.length} trampolines, ${section.overwrites.length} overwrites)`);
  }
}
