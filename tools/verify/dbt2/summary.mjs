#!/usr/bin/env node
// tools/verify/dbt2/summary.mjs - verifier: tables from mech.mjs reports (each Double Balore ROM against its gym-only
// baseline, the lone vanilla Balore).
//   node tools/verify/dbt2/summary.mjs --pair <dbt-mech.json>=<gym-mech.json> ... [--md <file>]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from '../../emu/scripts/juliusTwin-lib.mjs';

const a = parseArgs(process.argv.slice(2));
const pairs = [].concat(a.pair ?? []).map((p) => p.split('='));
const lines = [];
const out = (s) => lines.push(s);
const pct = (v, b) => (b ? `${v >= b ? '+' : ''}${Math.round(((v - b) / b) * 1000) / 10}%` : '-');
for (const [d, g] of pairs) {
  const D = JSON.parse(fs.readFileSync(d, 'utf8'));
  const G = g ? JSON.parse(fs.readFileSync(g, 'utf8')) : null;
  out(`\n## ${D.name}  (baseline ${G?.name ?? '-'})`);
  out(`errors: ${D.errors.map((e) => `${e.plan}: ${e.error.split('\n')[0]}`).join(' | ') || 'none'}; emulator ${D.emulator?.result} (${D.emulator?.frames} frames); baseline emulator ${G?.emulator?.result}`);
  out('| band/stagger | body | beams/3600 (lone) | flames/3600 (lone) | flames/beam | beam fail | flame fail | flame in part. slot | affine fail | embers made/tried | lag (lone) |');
  out('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of D.rate ?? []) {
    const base = G?.rate?.find((x) => x.band === r.band)?.perBody?.orig;
    const bl = G?.rate?.find((x) => x.band === r.band)?.lag;
    for (const [who, b] of Object.entries(r.perBody)) {
      out(`| ${r.band}-${r.stagger} | ${who} | ${b.per3600.beams} (${base?.per3600.beams ?? '-'}, ${pct(b.per3600.beams, base?.per3600.beams)}) | ${b.per3600.flames} (${base?.per3600.flames ?? '-'}, ${pct(b.per3600.flames, base?.per3600.flames)}) | ${b.flamesPerBeam} | ${b.beams.fail}/${b.beams.att} | ${b.flames.fail}/${b.flames.att} | ${b.flames.part} | ${b.affine.beam.fail + b.affine.flare.fail} | ${b.embers.att - b.embers.fail}/${b.embers.att} | ${r.lag} (${bl ?? '-'}) |`);
    }
  }
  out('\n| band/stagger | premature flame removals | hidden while armed | state-2 duration room / particle (p50, frames) | f72 room / part | beams at once (max, both-sweeping samples) | peaks room/part | OAM used max / max line cycles / over-budget samples | flame samples with dropped lines (any / half / all) | dropped lines by kind | palette bad samples |');
  out('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of [...(D.rate ?? []), ...(G?.rate ?? []).map((x) => ({ ...x, band: `LONE ${x.band}` }))]) {
    const t = r.track;
    const o = t.oam;
    out(`| ${r.band}-${r.stagger} | ${t.premature} | ${t.hiddenArmed} | ${t.armedFrames.room?.p50 ?? '-'} / ${t.armedFrames.part?.p50 ?? '-'} | ${JSON.stringify(t.f72.room)} / ${JSON.stringify(t.f72.part)} | ${t.maxSweeping}, ${t.bothSweepingSamples} | ${t.peaks.room}/${t.peaks.part} | ${o.maxCount} / ${o.maxLine} / ${o.overBudgetLines} of ${o.samples} | ${o.flameAnyDrop ?? 0} / ${o.flameHalfDrop ?? 0} / ${o.cycleDropped} of ${o.flamesChecked} (not in OAM ${o.notInOam}) | ${JSON.stringify(o.dropLines ?? {})} | ${t.pal.bad}/${t.pal.samples} |`);
  }
  if (D.damage) {
    const x = D.damage;
    const y = G?.damage;
    out(`\ndamage (god off, Soma still at x 120, lo band): hits ${x.hits} (${x.per3600}/3600; lone ${y?.hits} = ${y?.per3600}/3600), dmg ${JSON.stringify(x.dmg)} (lone ${JSON.stringify(y?.dmg)}), by range ${JSON.stringify(x.byRange)}; god after ${x.godAfter}`);
    out(`hitbox rel (room): ${JSON.stringify(x.hitbox?.room)}; (particle): ${JSON.stringify(x.hitbox?.part)}`);
  }
  for (const [k, v] of Object.entries(D.deaths ?? {})) {
    out(`\ndeaths ${k}: before ${JSON.stringify(v.statesBefore)}; first kill ${JSON.stringify({ killedAt: v.firstKill?.killedAt, pause: v.firstKill?.pause && { atSub: v.firstKill.pause.atSub, opened: v.firstKill.pause.opened, closed: v.firstKill.pause.closed, rows: `${v.firstKill.pause.rowsBefore}->${v.firstKill.pause.rowsAfter}`, problems: v.firstKill.pause.problemsAfter } })}`);
    out(`  after first: ${JSON.stringify(v.afterFirst)}`);
    out(`  end: ${JSON.stringify(v.end)}; left at +300: ${JSON.stringify(v.leftAt300)}; counters ${JSON.stringify(v.counters)}; premature ${v.track?.premature}; hiddenArmed ${v.track?.hiddenArmed}; pal bad ${v.track?.pal?.bad}/${v.track?.pal?.samples} ${JSON.stringify(v.track?.pal?.examples?.slice(0, 2))}`);
  }
  for (const s of D.stress ?? []) {
    out(`\nstress seed ${s.seed}: ${s.frames} frames; events ${JSON.stringify(s.events.filter((e) => e.what !== 'pause').map((e) => `${e.n}:${e.what}${e.stray?.length ? ` stray ${e.stray.length}` : ''}`))} pauses ${s.events.filter((e) => e.what === 'pause').length}; end ${JSON.stringify(s.end)}; fails ${JSON.stringify(s.counters.fails)}; premature ${s.track.premature} ${JSON.stringify(s.track.prematureExamples.slice(0, 3))}; hiddenArmed ${s.track.hiddenArmed}; pal bad ${s.track.pal.bad}/${s.track.pal.samples}`);
  }
  if (D.entryPause) out(`\nentry pause: ${JSON.stringify(D.entryPause)}`);
}
const text = lines.join('\n');
if (a.md) fs.writeFileSync(path.resolve(a.md), text);
console.log(text);
