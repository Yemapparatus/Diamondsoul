#!/usr/bin/env node
// tools/verify/dbt2/roms.mjs - scratch ROMs for the dbt2 verifier (mechanics parity & stability), built through the
// project's own code (test builds, DEBUG gym on), then instrumented in place (lib.mjs instrument: call-site counters).
//
//   node tools/verify/dbt2/roms.mjs --out <scratch dir> --build <spec> ...
//   spec  dbt:<base>[:<config>[:<seed>]]   Double Balore (both at once): the config grammar of
//                                          tools/emu/scripts/doubleBaloreTogether-roms.mjs (std, x2, all, keep<N>, ...)
//         gym:<base>[:<config>[:<seed>]]   the BASELINE: no Double Balore at all (a vanilla lone Balore); config
//                                          std | fast (speed module allplus: every type +50 %) | x2 (Balore +100 %, speed module allplus) | all (every mod but the two
//                                          Double Balore switches, the Balore challenge "both") | all+x2
//         --raw: do not instrument
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs, safeOutDir } from '../../emu/scripts/juliusTwin-lib.mjs';
import { parseBuild, patchBaloreSpeed, patchOption } from '../../emu/scripts/doubleBaloreTogether-roms.mjs';
import { allModsSettings } from '../../emu/scripts/diamond-all-lib.mjs';
import { instrument } from './lib.mjs';

function parseGym(spec) {
  let f = spec.split(':');
  if (f[0] === 'fuse') f = [`fuse:${f[1]}`, ...f.slice(2)];
  const [base, config = 'std', seed] = f;
  const b = { base, seed: seed ? Number(seed) : undefined, mods: {} };
  for (const c of config.split('+')) {
    if (c === 'std') continue;
    else if (c === 'x2') b.baloreSpeedClass = 8;
    else if (c === 'all') b.allMods = true;
    else if (c === 'fast') b.mods.enemySpeed = { profile: 'allplus' };
    else throw new Error(`gym config ${c}`);
  }
  if (b.allMods) {
    b.settings = (core) => {
      let d = allModsSettings(core, { test: true });
      d = core.setDiamondModEnabled(d, 'doubleBalore', false);
      d = core.setDiamondModEnabled(d, 'doubleBaloreTogether', false);
      return d;
    };
    b.mods.balore = { roomEffect: 'both' };
  }
  if (b.baloreSpeedClass && !b.allMods) b.mods.enemySpeed = { profile: 'allplus' };
  b.name = `gym-${base.replace(/[^\w-]+/g, '_')}-${config}${seed ? `-${seed}` : ''}`;
  return b;
}

export async function buildVerifyRoms({ out, specs, raw = false }) {
  const dir = safeOutDir(out);
  const builds = specs.map((s) => {
    const [kind, ...rest] = s.split(':');
    if (kind === 'dbt') return { kind, ...parseBuild(rest.join(':')) };
    if (kind === 'gym') return { kind, ...parseGym(rest.join(':')) };
    throw new Error(`spec ${s}: dbt:... or gym:...`);
  });
  const metas = await buildRoms({ out: dir, builds });
  const res = [];
  for (const m of metas) {
    const b = builds.find((x) => x.name === m.name);
    if (b.baloreSpeedClass) m.speedPatch = patchBaloreSpeed(m.file, b.baloreSpeedClass);
    for (const p of b.patches ?? []) (m.optionPatches ??= []).push({ what: p.what, ...patchOption(m.file, p) });
    if (!raw) m.instrumented = instrument(m.file);
    m.kind = b.kind;
    fs.writeFileSync(m.file.replace(/\.gba$/, '.json'), JSON.stringify(m, null, 1));
    res.push({ name: m.name, kind: b.kind, crc32: m.crc32, balore: m.targets.find((t) => t.id === 'balore'), spoiler: (m.spoiler ?? []).filter((l) => /Balore|Headhunter|Julius/.test(l)), warnings: m.warnings, sites: m.instrumented?.sites?.map((x) => `${x.site}:${x.via}`).join(' ') });
  }
  return res;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const specs = [].concat(a.build ?? []);
  if (!a.out || !specs.length) {
    console.error('usage: roms.mjs --out <dir> --build dbt:vanilla --build gym:vanilla ...');
    process.exitCode = 1;
  } else {
    buildVerifyRoms({ out: a.out, specs, raw: !!a.raw }).then(
      (r) => r.forEach((x) => console.log(JSON.stringify(x))),
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
