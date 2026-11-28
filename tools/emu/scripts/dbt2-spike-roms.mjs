#!/usr/bin/env node
// tools/emu/scripts/dbt2-spike-roms.mjs - scratch ROMs of the phase-2 spike for a true simultaneous Double Balore
// (research only; docs/re/diamond/double-balore-phase2.md). Through the project's own TypeScript code (test builds,
// gym on), then an instrumented copy of each (dbt2-spike-lib.mjs instrumentRom: counters, prototype switches):
//   gym-<base>      the gym alone (a LONE Balore: the baseline)
//   off-<base>      + Double Balore (both at once), copy at 100 %, throttle off (DBTO_RESERVE 0: dbt_throttle returns
//                   before dbt_sched, so the throttle is disabled entirely; only the peak / free counters run)
//   normal-<base>   + Double Balore (both at once), copy at 100 %, the current default throttle (normal)
// base = vanilla | cs (CopperSoul2026 + QoL, seed 424242). Each ROM X also gets X-i.gba (instrumented).
//   node tools/emu/scripts/dbt2-spike-roms.mjs --out <scratch dir> [--base vanilla,cs] [--kinds gym,off,normal]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRoms, parseArgs, safeOutDir } from './juliusTwin-lib.mjs';
import { instrumentRom } from './dbt2-spike-lib.mjs';

const BASES = { vanilla: { base: 'vanilla' }, cs: { base: 'CopperSoul2026', seed: 424242 } };

export async function buildSpikeRoms({ out, bases = ['vanilla'], kinds = ['gym', 'off', 'normal'] }) {
  const dir = safeOutDir(out);
  const builds = [];
  for (const b of bases) {
    for (const k of kinds) {
      const mods = k === 'gym' ? {} : { doubleBaloreTogether: { copyHpPercent: 100, throttle: k === 'off' ? 'off' : 'normal' } };
      builds.push({ name: `${k}-${b}`, ...BASES[b], mods });
    }
  }
  const metas = await buildRoms({ out: dir, builds });
  const res = [];
  for (const m of metas) {
    const inst = instrumentRom(m.file, m.file.replace(/\.gba$/, '-i.gba'), dir);
    fs.writeFileSync(m.file.replace(/\.gba$/, '-i.json'), JSON.stringify({ ...m, file: inst.dst, instrumented: inst }, null, 1));
    res.push({ name: m.name, crc32: m.crc32, instrumented: inst, balore: m.targets.find((t) => t.id === 'balore'), spoiler: (m.spoiler ?? []).filter((l) => /Balore/.test(l)), warnings: m.warnings });
  }
  return res;
}

/** Re-instruments the base ROMs already in `out` (after an instrumentation change) as <name>-<suffix>.gba. */
export function reinstrument({ out, suffix }) {
  const dir = safeOutDir(out);
  for (const f of ['dbt2-instr.bin', 'dbt2-instr.sym']) fs.rmSync(path.join(dir, f), { force: true });
  const res = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^(gym|off|normal)-(vanilla|cs)\.gba$/.test(x))) {
    const src = path.join(dir, f);
    const dst = src.replace(/\.gba$/, `-${suffix}.gba`);
    const inst = instrumentRom(src, dst, dir);
    const meta = JSON.parse(fs.readFileSync(src.replace(/\.gba$/, '.json'), 'utf8'));
    fs.writeFileSync(dst.replace(/\.gba$/, '.json'), JSON.stringify({ ...meta, file: dst, instrumented: inst }, null, 1));
    res.push(inst);
  }
  return res;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  if (a.out && a.reinstrument) {
    for (const r of reinstrument({ out: a.out, suffix: a.reinstrument })) console.log(JSON.stringify(r));
  } else if (!a.out) {
    console.error('usage: dbt2-spike-roms.mjs --out <scratch dir> [--base vanilla,cs] [--kinds gym,off,normal]');
    process.exitCode = 1;
  } else {
    buildSpikeRoms({ out: a.out, bases: String(a.base ?? 'vanilla').split(','), kinds: String(a.kinds ?? 'gym,off,normal').split(',') }).then(
      (r) => r.forEach((x) => console.log(JSON.stringify(x))),
      (e) => {
        console.error(e.stack || e.message);
        process.exitCode = 1;
      },
    );
  }
}
